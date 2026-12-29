import { waitForExtension } from "./extension-wait";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { createApp } from "../apps/api/app";
import { startPostgres } from "../scripts/postgres";
import { client } from "../packages/domain/client";
import type { Link } from "../packages/domain/html";

const root = mkdtempSync(join(tmpdir(), "cb-offline-"));
const db = await startPostgres(root, crypto.randomUUID(), 55443);
process.env.BACKUP_DIR = join(root, "backups");
process.env.ARCHIVE_ENABLED = "false";
const app = await createApp(db.url, crypto.randomUUID());
let offline = false;
let denied = false;
app.addHook("onRequest", async (req, reply) => {
  if (denied && req.url.startsWith("/api/"))
    return reply.code(401).send("expired");
  if (offline && req.url.startsWith("/api/"))
    return reply.code(503).send("offline");
});
try {
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const username = "offline-test";
  const auth = await client(base, null, () => {})("setup", {
    username,
    password: crypto.randomUUID(),
  });
  const api = client(base, auth, () => {});
  const { id: folder } = await api("collections", { title: "离线合集" });
  await api("bookmarks", {
    url: base + "/health",
    title: "原始标题",
    tags: ["测试"],
    collection: folder,
  });
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    ctx.setDefaultTimeout(8000);
    const cdp = await ctx.browser()!.newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", {
      path: resolve("apps/extension/.output/chrome-mv3"),
    });
    const extension = "chrome-extension://" + id + "/";
    const popup = ctx.pages()[0];
    await popup.goto(extension + "popup.html");
    // Seed the previous release's queue schema before opening the library.
    await popup.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const db = indexedDB.open("cloudbookmark-queue", 1);
          db.onupgradeneeded = () =>
            db.result.createObjectStore("ops", { keyPath: "key" });
          db.onsuccess = () => {
            db.result.close();
            resolve();
          };
          db.onerror = () => reject(db.error);
        }),
    );
    await popup.evaluate((data) => chrome.storage.local.set(data), {
      base,
      username,
      auth,
    });
    await popup.reload();
    await popup.getByText("原始标题", { exact: true }).waitFor();
    offline = true;
    await popup.reload();
    await popup.getByText("重试连接").waitFor();
    await popup.getByTitle("添加星标").click();
    await popup.getByTitle("取消星标").waitFor();
    await popup.getByTitle("移至回收站").click();
    await popup.getByText("撤销", { exact: true }).click();
    await popup.getByTitle("编辑书签").click();
    await popup.getByLabel("标题", { exact: true }).fill("离线修改");
    await popup.getByText("保存更改", { exact: true }).click();
    await popup.getByText("离线修改", { exact: true }).waitFor();
    await popup.reload();
    await popup.getByText("离线修改", { exact: true }).waitFor();
    await popup.getByText("重试连接").waitFor();
    const pending = await popup.evaluate(async () => {
      const type = "cb:bookmark-write";
      const { id } = await chrome.runtime.sendMessage({
        type,
        path: "bookmarks",
        body: { url: "https://example.org/local", title: "临时书签" },
      });
      await chrome.runtime.sendMessage({
        type,
        path: "star",
        body: { id, favorite: true },
      });
      await chrome.runtime.sendMessage({
        type,
        path: "bookmarks",
        body: {
          id,
          url: "https://example.org/local",
          title: "本地新建",
          tags: ["离线"],
        },
      });
      return chrome.runtime.sendMessage({ type: "cb:queue-list" });
    });
    assert.deepEqual(
      pending.ops.map((o: any) => o.path),
      ["star", "trash", "restore", "bookmarks", "bookmarks"],
    );
    const side = await ctx.newPage();
    await side.goto(extension + "sidepanel.html");
    await side.getByText("书签浏览").click();
    await side.getByText("本地新建").waitFor();
    await side.getByLabel("标签").selectOption("离线");
    assert.equal(await side.locator("a.sp-row").count(), 1);
    const stored = (await side.evaluate(() =>
      chrome.storage.local.get(["auth", "libraryCache"]),
    )) as any;
    assert.equal(stored.auth.access, auth.access);
    assert.ok(
      stored.libraryCache.links.some((l: Link) => l.title === "本地新建"),
    );
    offline = false;
    await side.getByText("重试连接").click();
    await side.locator(".cb-offline").waitFor({ state: "hidden" });
    // Connectivity returns on the first acknowledgement, before replay finishes.
    await waitForExtension(side, async () => {
      const queue = await chrome.runtime.sendMessage({ type: "cb:queue-list" });
      return queue.ok && queue.ops.length === 0;
    });
    const { links } = (await api("library")) as { links: Link[] };
    assert.equal(links.length, 2);
    assert.ok(
      links.every(
        (l) => l.favorite && !l.trashed && !l.id.startsWith("local:"),
      ),
    );
    assert.equal(links.find((l) => l.title === "离线修改")?.version, 5);
    assert.equal(links.find((l) => l.title === "本地新建")?.version, 2);
    const options = await ctx.newPage();
    await options.goto(extension + "options.html");
    await options.getByText(/已缓存 2 条/).waitFor();
    await options.getByRole("checkbox", { name: /后台同步/ }).uncheck();
    await waitForExtension(
      options,
      async () => !(await chrome.alarms.get("cb-library-sync")),
    );
    await options.getByRole("checkbox", { name: /后台同步/ }).check();
    await waitForExtension(
      options,
      async () =>
        (await chrome.alarms.get("cb-library-sync"))?.periodInMinutes === 15,
    );
    // A second device commits before the extension. The failed write must
    // stay visible until the user retries it against the refreshed version.
    const saved = links.find((l) => l.title === "离线修改")!;
    await api("star", {
      id: saved.id,
      version: saved.version,
      favorite: false,
    });
    await popup.evaluate(
      (b) =>
        chrome.runtime.sendMessage({
          type: "cb:bookmark-write",
          path: "star",
          body: { id: b.id, version: b.version, favorite: true },
        }),
      saved,
    );
    await options.getByRole("button", { name: "重试", exact: true }).click();
    await options.getByText(/离线同步队列（0）/).waitFor();
    await options.getByText(/缓存已刷新，已提交 1/).waitFor();
    const updated = (await api("library")).links.find(
      (l: Link) => l.id === saved.id,
    );
    assert.equal(updated.version, 7);
    assert.equal(updated.favorite, true);
    denied = true;
    await popup.evaluate(
      (b) =>
        chrome.runtime.sendMessage({
          type: "cb:bookmark-write",
          path: "star",
          body: { id: b.id, version: b.version, favorite: false },
        }),
      updated,
    );
    await waitForExtension(
      options,
      async () => !(await chrome.storage.local.get("auth")).auth,
    );
    await waitForExtension(
      options,
      async () =>
        !(await chrome.storage.local.get("libraryCache")).libraryCache,
    );
    denied = false;
    await options.evaluate((auth) => chrome.storage.local.set({ auth }), auth);
    const paused = await options.evaluate(() =>
      chrome.runtime.sendMessage({ type: "cb:queue-list" }),
    );
    assert.equal(paused.ops[0].status, "paused_auth");
    const resumed = await options.evaluate(() =>
      chrome.runtime.sendMessage({ type: "cb:queue-flush", resume: true }),
    );
    assert.equal(resumed.sent, 1);
    assert.equal(resumed.ops.length, 0);
    await options.getByText("清空本地缓存", { exact: true }).click();
    await options.getByText(/已缓存 0 条/).waitFor();
    offline = true;
    await popup.reload();
    await popup.getByText(/暂无本地书签/).waitFor();
    offline = false;
    await popup.getByText("重试连接").click();
    await popup.getByText("离线修改", { exact: true }).waitFor();
    await options.evaluate(() =>
      chrome.storage.local.set({
        base: "https://other.example",
        username: "",
        auth: null,
      }),
    );
    await waitForExtension(
      options,
      async () =>
        !(await chrome.storage.local.get("libraryCache")).libraryCache,
    );
    await options.evaluate((data) => chrome.storage.local.set(data), {
      base,
      username,
      auth,
    });
    offline = true;
    await popup.reload();
    await popup.getByText(/暂无本地书签/).waitFor();
    offline = false;
    await popup.getByText("重试连接").click();
    await popup.getByText("离线修改", { exact: true }).waitFor();
    await popup.getByTitle("退出登录").click();
    await waitForExtension(
      options,
      async () =>
        !(await chrome.storage.local.get("libraryCache")).libraryCache,
    );
    await side.getByText("请先登录", { exact: true }).waitFor();
    console.log("Chrome offline, replay, cache controls and logout OK");
  } finally {
    await ctx.close();
  }
} finally {
  await app.close();
  await db.stop();
}
