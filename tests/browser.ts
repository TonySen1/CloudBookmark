import { waitForExtension } from "./extension-wait";
import { chromium } from "playwright";
import { createApp } from "../apps/api/app.ts";
import { startPostgres } from "../scripts/postgres.ts";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtempSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import pg from "pg";
const root = mkdtempSync(join(tmpdir(), "cb-browser-"));
mkdirSync(".cache", { recursive: true });
const db = await startPostgres(root, crypto.randomUUID(), 55442);
process.env.BACKUP_DIR = join(root, "backups");
process.env.ARCHIVE_ENABLED = "false";
const app = await createApp(db.url, crypto.randomUUID());
const base = await app.listen({ host: "127.0.0.1", port: 0 });
const username = "tester",
  password = crypto.randomUUID();
try {
  for (const channel of ["chrome", "msedge"]) {
    const browser = await chromium.launch({ channel, headless: true });
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      page.setDefaultTimeout(4500);
      page.on("pageerror", (err) => console.error(err));
      const sample = await page.screenshot({
        clip: { x: 0, y: 0, width: 24, height: 24 },
      });
      const violations: string[] = [];
      await page.exposeFunction("recordPolicyViolation", (directive: string) => {
        violations.push(directive);
      });
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) => {
          (window as any).recordPolicyViolation(event.effectiveDirective);
        });
      });
      const home = await page.goto(base);
      assert.ok(home?.headers()["content-security-policy"]?.includes("script-src 'self'"));
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
      await page.getByLabel("切换明暗主题").click();
      assert.equal(
        await page.evaluate(() => document.documentElement.dataset.theme),
        "dark",
      );
      await page.getByLabel("切换明暗主题").click();
      assert.equal(
        await page.evaluate(() => document.documentElement.dataset.theme),
        "light",
      );
      await page.getByLabel("用户名").fill(username);
      await page.getByLabel("密码", { exact: true }).fill(password);
      await page
        .getByRole("button", {
          name: channel === "chrome" ? "创建并进入" : "登录",
        })
        .click();
      await page.getByTitle("新建合集").click();
      const dialog = page.locator("dialog");
      await dialog.getByLabel("合集名称").fill("开发资源 " + channel);
      await dialog.getByText("保存").click();
      await page
        .getByRole("heading", { name: "开发资源 " + channel })
        .waitFor();
      await page.getByText("添加书签", { exact: true }).click();
      await dialog.getByLabel("网址").fill("https://example.org/" + channel);
      await dialog.getByLabel("标题").fill("参考资料 " + channel);
      await dialog.getByLabel("标签").fill("示例,收藏");
      await dialog.getByText("保存").click();
      await page.getByText("参考资料 " + channel).waitFor();
      await page.getByTitle("编辑书签").click();
      await dialog.locator("select").selectOption("");
      await dialog.getByText("保存").click();
      await page.getByRole("heading", { name: "全部书签" }).waitFor();
      await page.getByLabel("搜索").fill(channel);
      await page.getByTitle("添加星标").click();
      await page.getByTitle("取消星标").waitFor();
      await page.locator("nav").getByText("星标书签").click();
      await page.getByText("参考资料 " + channel, { exact: true }).waitFor();
      await page.getByTitle("取消星标").click();
      await page.getByText("还没有星标书签").waitFor();
      const openMaint = async (label: string) => {
        const maintBtn = page.locator("nav .nav-group-btn").filter({ hasText: "维护" });
        if ((await maintBtn.getAttribute("aria-expanded")) !== "true") {
          await maintBtn.click();
        }
        await page.locator("nav").getByText(label).click();
      };
      const switchView = async (label: string) => {
        await page.getByTitle("切换视图").click();
        await page.locator(".dropdown-menu").getByText(label, { exact: true }).click();
      };
      const refreshWeb = async () => {
        const more = page.getByTitle("更多操作");
        if (await more.isVisible()) {
          await more.click();
          await page.locator(".dropdown-menu").getByText("刷新书签库").click();
        } else {
          await page.getByTitle("刷新").click();
        }
      };
      const setThemeInSettings = async (label: string) => {
        await page.locator("aside footer").getByText("设置").click();
        await dialog.locator(".settings-nav").getByText("外观").click();
        await dialog.getByTitle(label).click();
        await dialog.getByTitle("关闭").click();
      };
      await page.locator("nav").getByText("全部书签").click();
      await page.getByLabel("搜索").fill(channel);
      await page.getByTitle("移至回收站").click();
      await page.locator(".notice").getByText("撤销").waitFor();
      await page.getByText("没有匹配的书签").waitFor();
      await page.locator("aside").getByText("回收站").click();
      await page.getByTitle("恢复").click();
      await page.getByText("回收站为空").waitFor();
      await page.locator("nav").getByText("全部书签").click();
      const source =
        '<DL><DT><A HREF="https://example.org/icon-' +
        channel +
        '" ICON="data:image/png;base64,' +
        sample.toString("base64") +
        '">图标 ' +
        channel +
        "</A></DL>";
      await page.locator("aside footer").getByText("设置").click();
      await dialog.locator(".settings-nav").getByText("导入与导出").click();
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "bookmarks.html",
        mimeType: "text/html",
        buffer: Buffer.from(source),
      });
      await dialog.locator(".notice").getByText(/已导入/).waitFor();
      await dialog.getByTitle("关闭").click();
      await page.getByText("图标 " + channel, { exact: true }).waitFor();
      await page
        .locator(".rows .letter img[src^='data:']")
        .first()
        .evaluate((img: HTMLImageElement) => img.decode());
      await openMaint("网页归档");
      await page.getByRole("button", { name: /^等待处理 [0-9]/ }).click();
      await page.locator(".doc-state").first().waitFor();
      assert.equal(
        await page.getByRole("button", { name: "批量重试" }).isDisabled(),
        true,
      );
      await page.locator("nav").getByText("全部书签").click();
      await page.getByTitle("新建合集").click();
      await dialog.getByLabel("合集名称").fill("子目录 " + channel);
      await dialog.getByText("保存").click();
      await page.getByRole("heading", { name: "子目录 " + channel }).waitFor();
      const sourceFolder = page
        .locator("nav button")
        .filter({ hasText: "子目录 " + channel });
      const parent = page
        .locator("nav button")
        .filter({ hasText: "开发资源 " + channel });
      await sourceFolder.dragTo(parent);
      await page.getByText("合集位置已更新").waitFor();
      // Parent folder can collapse and re-expand its children in Web.
      await page.getByLabel("折叠开发资源 " + channel).click();
      assert.equal(await sourceFolder.count(), 0);
      await page.getByLabel("展开开发资源 " + channel).click();
      await sourceFolder.waitFor();
      await sourceFolder.click({ button: "right" });
      await page.getByText("移出上级合集").click();
      await page.waitForFunction(
        (n) =>
          Array.from(document.querySelectorAll<HTMLElement>("nav .folder-row")).some(
            (x) => x.textContent?.includes(n) && x.style.paddingLeft === "4px",
          ),
        "子目录 " + channel,
      );
      await page.locator("nav").getByText("全部书签").click();
      await page.getByTitle("更多操作").click();
      await page.locator(".dropdown-menu").getByText("多选书签").click();
      await page.getByLabel("全选当前结果").check();
      await page.getByText("添加标签", { exact: true }).click();
      await dialog.getByLabel("标签").fill("批量检查");
      await dialog.getByText("确认").click();
      await page
        .locator(".tag")
        .filter({ hasText: "批量检查" })
        .first()
        .waitFor();
      const entry = page.locator(".entry").first();
      await entry.click({ button: "right" });
      await page.getByText("移动 1 条到…").click();
      await dialog
        .getByLabel("目标合集")
        .selectOption({ label: "开发资源 " + channel });
      await dialog.getByText("确认").click();
      await dialog.waitFor({ state: "hidden" });
      await page.locator(".notice").getByText("已处理 1 条书签").waitFor();
      await entry.dragTo(page.locator("nav").getByText("未分类"));
      await page.waitForFunction(
        () => !document.querySelector(".entry .meta svg"),
      );
      await switchView("网格视图");
      await page.locator(".tiles .entry").first().waitFor();
      await page.getByTitle("归档与附件").first().click();
      await dialog.getByText("等待处理").waitFor();
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "preview.png",
        mimeType: "image/png",
        buffer: sample,
      });
      await dialog.getByText("预览附件", { exact: true }).click();
      await dialog.locator('img[src^="blob:"]').evaluate((img: HTMLImageElement) => img.decode());
      await dialog.getByTitle("关闭").click();
      await page.locator("aside footer").getByText("设置").click();
      await dialog.locator(".settings-nav").getByText("备份").click();
      await dialog.getByText("立即备份").click();
      await dialog.getByText("本地快照已写入").waitFor();
      await dialog.getByTitle("关闭").click();
      await page
        .locator(".tiles .letter img[src^='data:']")
        .first()
        .evaluate((img: HTMLImageElement) => img.decode());
      await page.screenshot({ path: ".cache/" + channel + ".png" });
      // Theme: dark applies immediately, survives reload, and matches extension palette.
      const theme = () =>
        page.evaluate(() => document.documentElement.dataset.theme);
      assert.equal(await theme(), "light");
      await setThemeInSettings("深色主题");
      assert.equal(await theme(), "dark");
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.body).backgroundColor,
        ),
        "rgb(17, 22, 26)",
      );
      assert.equal(
        await page.evaluate(() => localStorage.getItem("theme")),
        "dark",
      );
      await page.reload();
      await page.locator(".tiles .entry").first().waitFor();
      assert.equal(await theme(), "dark");
      await page.screenshot({ path: ".cache/" + channel + "-dark.png" });
      await setThemeInSettings("跟随系统");
      assert.equal(await theme(), "light");
      assert.equal(
        await page.evaluate(() => localStorage.getItem("theme")),
        "system",
      );
      await setThemeInSettings("浅色主题");
      assert.equal(await theme(), "light");
      // Views and field preferences: list/grid/masonry only (title view removed),
      // hiding fields hides them immediately, persists across reload and can be restored.
      await switchView("分栏视图");
      await page.locator(".masonry .entry").first().waitFor();
      assert.ok((await page.locator(".masonry .entry").count()) >= 2);
      await page.screenshot({ path: ".cache/" + channel + "-masonry.png" });
      await page.getByTitle("切换视图").click();
      assert.equal(
        await page.locator(".dropdown-menu").getByText("显示外部封面").isVisible(),
        true,
      );
      assert.equal(
        await page.locator(".dropdown-menu").getByText("标题视图").count(),
        0,
      );
      await page.keyboard.press("Escape");
      await page.getByTitle("显示字段").click();
      const fieldsMenu = page.locator(".fields-menu");
      await fieldsMenu.waitFor();
      assert.equal(await page.locator("dialog[open]").count(), 0);
      await page.screenshot({ path: ".cache/" + channel + "-fields.png" });
      await fieldsMenu.getByLabel("时间").uncheck();
      await fieldsMenu.getByLabel("标签").uncheck();
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".entry time").count(), 0);
      assert.equal(await page.locator(".tag").count(), 0);
      await page.reload();
      await page.locator(".masonry .entry").first().waitFor();
      assert.equal(await page.locator(".entry time").count(), 0);
      assert.equal(await page.locator(".tag").count(), 0);
      await page.getByTitle("显示字段").click();
      await fieldsMenu.waitFor();
      assert.equal(await fieldsMenu.getByLabel("时间").isChecked(), false);
      await fieldsMenu.getByLabel("时间").check();
      await fieldsMenu.getByLabel("标签").check();
      await page.keyboard.press("Escape");
      assert.ok((await page.locator(".tag").count()) > 0);
      await switchView("网格视图");
      await page.locator(".tiles .entry").first().waitFor();
      // Duplicates and dead-link management: merge keeps one, trashes the rest,
      // and the link check panel stays idle until the user asks for a check.
      const token = (
        await app.inject({
          method: "POST",
          url: "/api/login",
          payload: { username, password },
        })
      ).json().access;
      for (const [title, url] of [
        ["重复甲 " + channel, "https://example.org/dup-" + channel],
        [
          "重复乙 " + channel,
          "http://www.example.org/dup-" + channel + "/?utm_source=x#part",
        ],
      ]) {
        const res = await app.inject({
          method: "POST",
          url: "/api/bookmarks",
          payload: { title, url },
          headers: {
            authorization: "Bearer " + token,
            "idempotency-key": crypto.randomUUID(),
          },
        });
        assert.equal(res.statusCode, 200, res.body);
      }
      await refreshWeb();
      await openMaint("重复书签");
      await page.locator(".dup-group").waitFor();
      assert.equal(await page.locator(".dup-group").count(), 1);
      assert.equal(await page.locator(".dup-item").count(), 2);
      await page.screenshot({ path: ".cache/" + channel + "-dupes.png" });
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: /合并 1 条到所选/ }).click();
      await page.locator(".notice").getByText("已合并 1 条重复书签").waitFor();
      await page.locator(".dup-panel").getByText("没有发现重复").waitFor();
      const remaining = await app.inject({
        url: "/api/duplicates",
        headers: { authorization: "Bearer " + token },
      });
      assert.equal(
        remaining
          .json()
          .groups.filter((g: any) => g.key.includes("-dup-" + channel)).length,
        0,
      );
      await page.locator("aside").getByText("回收站").click();
      const trashed = page.locator(".tiles .entry");
      await trashed.first().waitFor();
      assert.equal(await trashed.count(), 1);
      assert.match(
        await trashed.first().innerText(),
        new RegExp("重复[甲乙] " + channel),
      );
      const cleanup = new pg.Pool({ connectionString: db.url });
      try {
        await cleanup.query(
          "delete from bookmarks where trashed is not null and title = any($1)",
          [["重复甲 " + channel, "重复乙 " + channel]],
        );
      } finally {
        await cleanup.end();
      }
      await openMaint("死链检查");
      await page.locator(".checks-panel").getByText("尚未检查").waitFor();
      assert.equal(
        await page
          .getByRole("button", { name: /^检查全部书签$/ })
          .isEnabled(),
        true,
      );
      assert.equal(await page.locator(".check-item").count(), 0);
      await page.screenshot({ path: ".cache/" + channel + "-checks.png" });
      await page.locator("nav").getByText("全部书签").click();
      await switchView("网格视图");
      await page.locator(".tiles .entry").first().waitFor();
      // Reminders: set from the edit dialog, confirm the in-app banner, the browser
      // notification handoff, snooze and completion. No real OS toast is checked.
      const remindTitle = "提醒测试 " + channel;
      const createdRemind = await app.inject({
        method: "POST",
        url: "/api/bookmarks",
        payload: {
          title: remindTitle,
          url: "https://example.org/remind-" + channel,
        },
        headers: {
          authorization: "Bearer " + token,
          "idempotency-key": crypto.randomUUID(),
        },
      });
      assert.equal(createdRemind.statusCode, 200, createdRemind.body);
      await refreshWeb();
      const remindEntry = page
        .locator(".tiles .entry")
        .filter({ hasText: remindTitle });
      await remindEntry.waitFor();
      await remindEntry.getByTitle("编辑书签").click();
      await dialog.getByLabel("提醒时间").fill("2026-01-01T09:00");
      await dialog.getByText("保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.locator(".due-banner").waitFor();
      assert.match(await page.locator(".due-banner").innerText(), /提醒测试 /);
      assert.equal(
        await page
          .locator(".tiles .entry")
          .filter({ hasText: remindTitle })
          .locator(".remind-chip.due")
          .count(),
        1,
      );
      await page.screenshot({ path: ".cache/" + channel + "-due.png" });
      await page.evaluate(`(() => {
        const sent = [];
        window.__notified = sent;
        function FakeNotification(title, options) {
          this.title = title;
          this.options = options;
          sent.push({ title, options });
        }
        FakeNotification.permission = "granted";
        FakeNotification.requestPermission = () => Promise.resolve("granted");
        FakeNotification.prototype.close = () => {};
        FakeNotification.prototype.addEventListener = () => {};
        FakeNotification.prototype.removeEventListener = () => {};
        FakeNotification.prototype.dispatchEvent = () => true;
        window.Notification = FakeNotification;
      })()`);
      await refreshWeb();
      await page.waitForFunction(
        () => ((window as any).__notified || []).length > 0,
      );
      const notified = await page.evaluate(() => (window as any).__notified);
      assert.match(JSON.stringify(notified[0]), /提醒测试 /);
      assert.ok(String(notified[0].options.tag).startsWith("cloudbookmark-"));
      await refreshWeb();
      await page.waitForTimeout(300);
      assert.equal(
        await page.evaluate(() => (window as any).__notified.length),
        1,
      );
      await openMaint("到期提醒");
      await page.locator(".remind-panel").waitFor();
      await page
        .locator(".notify-state.on")
        .getByText("浏览器通知已开启")
        .waitFor();
      assert.equal(await page.locator(".due-banner").count(), 0);
      const dueItem = page.locator(".remind-item.due");
      await dueItem.first().waitFor();
      assert.equal(await dueItem.count(), 1);
      assert.match(await dueItem.first().innerText(), /提醒测试 /);
      assert.match(await dueItem.first().innerText(), /已到期/);
      await page.screenshot({ path: ".cache/" + channel + "-reminders.png" });
      await dueItem.first().getByRole("button", { name: /延后 1 天/ }).click();
      await page.locator(".notice").getByText(/已延后到/).waitFor();
      await page.waitForFunction(
        () => document.querySelectorAll(".remind-item.due").length === 0,
      );
      const upcoming = page.locator(".remind-item");
      assert.equal(await upcoming.count(), 1);
      assert.match(await upcoming.first().innerText(), /还有 1 天/);
      await upcoming.first().getByRole("button", { name: /完成/ }).click();
      await page.locator(".notice").getByText("已完成提醒").waitFor();
      await page.locator(".remind-panel").getByText("没有待处理的提醒").waitFor();
      assert.equal(await page.locator(".remind-item").count(), 0);
      const afterRemind = await app.inject({
        url: "/api/library",
        headers: { authorization: "Bearer " + token },
      });
      assert.equal(
        afterRemind.json().links.find((b: any) => b.title === remindTitle)
          .remind_at,
        null,
      );
      await page.locator("nav").getByText("全部书签").click();
      await switchView("网格视图");
      await page.locator(".tiles .entry").first().waitFor();
      // Reader highlights, annotations and anchor relocation across body edits.
      const noteTitle = "批注测试 " + channel;
      const noteUrl = "https://example.org/notes-" + channel;
      const createdNote = await app.inject({
        method: "POST",
        url: "/api/bookmarks",
        payload: { title: noteTitle, url: noteUrl },
        headers: {
          authorization: "Bearer " + token,
          "idempotency-key": crypto.randomUUID(),
        },
      });
      assert.equal(createdNote.statusCode, 200, createdNote.body);
      const noteId = createdNote.json().id;
      const notePool = new pg.Pool({ connectionString: db.url });
      const setBody = (text: string) =>
        notePool.query("update documents set body=$1 where bookmark=$2", [
          text,
          noteId,
        ]);
      async function selectText(phrase: string) {
        await page.evaluate(`(() => {
          const root = document.querySelector(".reader");
          if (!root) throw new Error("reader missing");
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            const i = node.textContent.indexOf(${JSON.stringify(phrase)});
            if (i >= 0) {
              const range = document.createRange();
              range.setStart(node, i);
              range.setEnd(node, i + ${JSON.stringify(phrase)}.length);
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(range);
              root.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
              return;
            }
          }
          throw new Error("phrase not found");
        })()`);
      }
      async function openReader() {
        await page
          .locator(".tiles .entry")
          .filter({ hasText: noteTitle })
          .getByTitle("归档与附件")
          .click();
        await dialog.locator(".reader").waitFor();
      }
      async function closeReader() {
        await dialog.getByTitle("关闭").click();
        await dialog.waitFor({ state: "hidden" });
      }
      try {
        const initial =
          "开篇导语。云端批注功能用来标记重点段落。中间还有一段普通文字。最后是收尾句。";
        await setBody(initial);
        await refreshWeb();
        await page
          .locator(".tiles .entry")
          .filter({ hasText: noteTitle })
          .waitFor();
        await openReader();
        await selectText("标记重点段落");
        await dialog.locator(".selection-bar").waitFor();
        assert.equal(await dialog.locator(".selection-bar .swatch").count(), 4);
        await dialog.getByTitle("黄色高亮").click();
        await dialog.locator(".side-msg").getByText("已添加高亮").waitFor();
        await dialog.locator("mark.hl.yellow").waitFor();
        assert.equal(
          await dialog.locator("mark.hl.yellow").innerText(),
          "标记重点段落",
        );
        assert.equal(
          await dialog.locator(".hl-card .hl-quote").innerText(),
          "标记重点段落",
        );
        assert.equal(await dialog.locator(".selection-bar").count(), 0);
        await dialog.getByLabel("添加批注").fill("这里说明了批注用途");
        await dialog.getByRole("button", { name: "添加批注" }).click();
        await dialog
          .locator(".ann-item")
          .getByText("这里说明了批注用途")
          .waitFor();
        await dialog.getByTitle("编辑批注").click();
        await dialog.getByLabel("编辑批注").fill("这里说明了批注用途（已编辑）");
        await dialog.getByRole("button", { name: "保存" }).click();
        await dialog.locator(".side-msg").getByText("批注已更新").waitFor();
        await dialog
          .locator(".ann-item")
          .getByText("这里说明了批注用途（已编辑）")
          .waitFor();
        await closeReader();
        // Persisted across closing and reopening the archive dialog.
        await openReader();
        await dialog.locator("mark.hl.yellow").waitFor();
        await dialog
          .locator(".ann-item")
          .getByText("这里说明了批注用途（已编辑）")
          .waitFor();
        await page.screenshot({ path: ".cache/" + channel + "-reader.png" });
        await page.getByTitle("深色主题").click().catch(() => {});
        await page.evaluate(() => {
          document.documentElement.dataset.theme = "dark";
        });
        await page.screenshot({
          path: ".cache/" + channel + "-reader-dark.png",
        });
        await page.evaluate(() => {
          document.documentElement.dataset.theme = "light";
        });
        // Text inserted before the quote: relocated by unique quote + context.
        await setBody("补充说明。" + initial);
        await closeReader();
        await openReader();
        await dialog
          .locator(".hl-state")
          .getByText("正文已变化，已按上下文重新定位")
          .waitFor();
        assert.equal(
          await dialog.locator("mark.hl.yellow").innerText(),
          "标记重点段落",
        );
        // Quote removed from the body: stays pending until rebound manually.
        await setBody("开篇导语。云端批注功能用来。中间还有一段普通文字。最后是收尾句。");
        await closeReader();
        await openReader();
        await dialog
          .locator(".hl-state.warn")
          .getByText("待定位：正文中未找到引文")
          .waitFor();
        assert.equal(await dialog.locator("mark.hl").count(), 0);
        await selectText("普通文字");
        await dialog
          .getByRole("button", { name: "重新绑定所选文字" })
          .click();
        await dialog
          .locator(".side-msg")
          .getByText("已重新绑定所选文字")
          .waitFor();
        await dialog.locator("mark.hl.yellow").waitFor();
        assert.equal(
          await dialog.locator("mark.hl.yellow").innerText(),
          "普通文字",
        );
        assert.equal(
          await dialog.locator(".hl-card .hl-quote").innerText(),
          "普通文字",
        );
        page.once("dialog", (d) => d.accept());
        await dialog.getByTitle("删除批注").click();
        await dialog.locator(".ann-item").waitFor({ state: "detached" });
        page.once("dialog", (d) => d.accept());
        await dialog.getByTitle("删除高亮").click();
        await dialog.locator(".hl-card").waitFor({ state: "detached" });
        await dialog.locator(".side-empty").waitFor();
        assert.equal(await dialog.locator("mark.hl").count(), 0);
        const emptyList = await app.inject({
          url: "/api/highlights/" + noteId,
          headers: { authorization: "Bearer " + token },
        });
        assert.deepEqual(emptyList.json().items, []);
        await closeReader();
      } finally {
        await notePool.query("delete from bookmarks where id=$1", [noteId]);
        await notePool.end();
      }
      await page.setViewportSize({ width: 390, height: 800 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= 390),
      );
      await switchView("分栏视图");
      await page.locator(".masonry .entry").first().waitFor();
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= 390),
      );
      await switchView("列表视图");
      await page.locator(".rows .entry").first().waitFor();
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= 390),
      );
      // Cover requests stay opt-in. A failed URL should not be requested
      // again on every layout change, and must not leave an empty card slot.
      await page.setViewportSize({ width: 1280, height: 800 });
      let failures = 0;
      await page.route("https://cover.example/**", async (route) => {
        assert.equal(route.request().headers().referer, undefined);
        if (route.request().url().endsWith("/missing")) {
          failures++;
          await route.fulfill({ status: 404 });
        } else {
          await route.fulfill({ contentType: "image/png", body: sample });
        }
      });
      await page.route("**/api/library", async (route) => {
        const response = await route.fetch();
        const library = await response.json();
        const active = library.links.filter((b: { trashed: string | null }) => !b.trashed);
        active[0].cover = "https://cover.example/sample";
        active[1].cover = "https://cover.example/missing";
        await route.fulfill({ response, json: library });
      });
      await page.reload();
      await page.locator(".rows .entry").first().waitFor();
      await switchView("分栏视图");
      assert.equal(await page.locator(".cover-slot").count(), 0);
      page.once("dialog", (d) => d.accept());
      await switchView("显示外部封面");
      const cover = page.locator('img.cover[src$="/sample"]');
      await cover.evaluate((img: HTMLImageElement) => img.decode());
      await page.waitForFunction(() => document.querySelectorAll(".cover-slot").length === 1);
      assert.equal(failures, 1);
      assert.ok(await cover.evaluate((img) => img.clientHeight > 0));
      await switchView("列表视图");
      await switchView("网格视图");
      await cover.evaluate((img: HTMLImageElement) => img.decode());
      assert.equal(await page.locator(".cover-slot").count(), 1);
      assert.equal(failures, 1);
      await switchView("隐藏外部封面");
      assert.equal(await page.locator(".cover-slot").count(), 0);
      assert.deepEqual(violations, []);
      console.log(channel, "Web OK");
    } finally {
      await browser.close();
    }
  }
  for (const channel of (process.env.CHECK_EXT || "chrome,msedge")
    .split(",")
    .filter(Boolean)) {
    const dir = resolve("apps/extension/.output/chrome-mv3");
    const ctx = await chromium.launchPersistentContext("", {
      channel,
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"],
    });
    try {
      const page = ctx.pages()[0];
      const session = await ctx.browser()!.newBrowserCDPSession();
      const { id } = await session.send("Extensions.loadUnpacked", {
        path: dir,
      });
      const popup = await ctx.newPage();
      await popup.goto("chrome-extension://" + id + "/popup.html");
      console.log("extension loaded", await popup.title());
      await popup.getByLabel("服务器地址").fill(base);
      await popup.getByLabel("用户名").fill(username);
      await popup.getByLabel("密码", { exact: true }).fill(password);
      await popup.screenshot({ path: ".cache/ext-login-" + channel + ".png" });
      await page.goto(base + "/health?source=" + channel);
      await page.bringToFront();
      popup.setDefaultTimeout(4500);
      popup.on("pageerror", (e) => console.error(e));
      const writes: string[] = [];
      const waitForQueue = () =>
        waitForExtension(popup, async () => {
          const queue = await chrome.runtime.sendMessage({ type: "cb:queue-list" });
          return queue.ok && queue.ops.length === 0;
        });
      ctx.on("request", (req) => {
        if (req.url().endsWith("/api/bookmarks")) writes.push(req.url());
      });
      await popup.getByRole("button", { name: "登录书签库" }).click();
      await popup.getByText("开发资源 " + channel, { exact: true }).waitFor();
      assert.equal(writes.length, 0);
      await popup.screenshot({
        path: ".cache/popup-" + channel + ".png",
        clip: { x: 0, y: 0, width: 800, height: 600 },
      });
      // Reverse the transition before it ends. The final width and hit targets
      // must match the grid, even when a toggle interrupts the previous one.
      const pane = popup.locator(".app > main");
      const railWidth = () => pane.evaluate((el) => el.getBoundingClientRect().left);
      const full = await railWidth();
      const fold = popup.getByTitle("折叠侧边栏");
      const expand = popup.getByTitle("展开侧边栏");
      await fold.click();
      await expand.click();
      await pane.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      assert.equal(await railWidth(), full);
      await popup.emulateMedia({ reducedMotion: "reduce" });
      await fold.click();
      await expand.waitFor();
      assert.ok((await railWidth()) < full);
      assert.equal(await pane.evaluate((el) => el.getAnimations().length), 0);
      await expand.click();
      await fold.waitFor();
      assert.equal(await railWidth(), full);
      await popup.emulateMedia({ reducedMotion: "no-preference" });
      await popup.getByLabel("搜索书签").fill("参考资料 " + channel);
      await popup.locator(".row").first().waitFor();
      assert.equal(await popup.locator(".row").count(), 1);
      await popup.getByText("开发资源 " + channel, { exact: true }).click();
      await popup.getByTitle("收藏当前页").click();
      await popup.getByText("已收藏到 开发资源 " + channel).waitFor();
      await waitForQueue();
      assert.equal(writes.length, 1);
      assert.equal(await popup.locator(".saved-dot").count(), 0);
      await popup.getByTitle("当前页面已收藏（点击编辑）").click();
      await popup.getByLabel("标题").fill("扩展保存 " + channel);
      await popup.getByText("保存更改").click();
      await popup.getByText("更改已保存").waitFor();
      await waitForQueue();
      assert.equal(writes.length, 2);
      await popup.getByTitle("选项").click();
      await popup.locator(".cb-settings").waitFor();
      await popup.screenshot({
        path: ".cache/ext-settings-" + channel + ".png",
        clip: { x: 0, y: 0, width: 800, height: 600 },
      });
      await popup.getByRole("button", { name: "返回书签库" }).click();
      await popup.getByLabel("搜索书签").waitFor();
      await popup.reload();
      await popup.getByText("扩展保存 " + channel, { exact: true }).waitFor();
      await waitForQueue();
      assert.equal(writes.length, 2);
      await popup.getByTitle("编辑书签").click();
      await popup.getByLabel("标签").fill("测试");
      await popup.getByText("保存更改").click();
      await popup.getByText("更改已保存").waitFor();
      // Extension star & starred view check
      await popup.getByTitle("添加星标").first().click();
      await popup.getByTitle("取消星标").first().waitFor();
      await popup.locator("nav").getByText("星标书签").click();
      await popup.getByText("扩展保存 " + channel, { exact: true }).waitFor();
      await popup.getByTitle("取消星标").first().click();
      await popup.getByText("还没有星标书签").waitFor();
      await popup.getByText("开发资源 " + channel, { exact: true }).click();
      const commands = await popup.evaluate(() => chrome.commands.getAll());
      assert.ok(commands.some((c) => c.name === "collect"));
      assert.ok(commands.some((c) => c.name === "open-sidepanel"));
      // Options page: connection test & version check
      const optionsPage = await ctx.newPage();
      await optionsPage.goto("chrome-extension://" + id + "/options.html");
      await optionsPage.getByLabel("服务器地址").fill(base);
      await optionsPage.getByRole("button", { name: "检测连接" }).click();
      await optionsPage.getByText(/连接成功/).waitFor();
      await optionsPage.getByText("扩展版本：0.6.4").waitFor();
      const savedBase = await optionsPage.evaluate(async () => {
        const d = (await chrome.storage.local.get("base")) as { base?: string };
        return d.base;
      });
      assert.equal(savedBase, new URL(base).origin);
      const webHref = await popup
        .getByRole("link", { name: /打开网页版/ })
        .getAttribute("href");
      assert.ok(webHref?.startsWith(new URL(base).origin));
      // Offline queue isolation + idempotent flush
      const queuedUrl = base + "/health?queued=" + channel;
      const otherAcctKey = "https://other.example|someone";
      await optionsPage.evaluate(
        async ({ baseUrl, user, qUrl, otherKey }) => {
          await new Promise<void>((resolve, reject) => {
            const req = indexedDB.open("cloudbookmark-queue");
            req.onupgradeneeded = () => {
              if (!req.result.objectStoreNames.contains("ops")) {
                req.result.createObjectStore("ops", { keyPath: "key" });
              }
            };
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction("ops", "readwrite");
              const store = tx.objectStore("ops");
              store.put({
                key: crypto.randomUUID(),
                accountKey: baseUrl.replace(/\/$/, "") + "|" + user,
                path: "bookmarks",
                body: { url: qUrl, title: "离线队列测试", tags: [] },
                created: Date.now(),
                attempts: 0,
                status: "pending",
              });
              store.put({
                key: crypto.randomUUID(),
                accountKey: otherKey,
                path: "bookmarks",
                body: { url: "https://other.example/keep", title: "其他账号" },
                created: Date.now(),
                attempts: 0,
                status: "pending",
              });
              tx.oncomplete = () => {
                db.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
            req.onerror = () => reject(req.error);
          });
        },
        { baseUrl: base, user: username, qUrl: queuedUrl, otherKey: otherAcctKey },
      );
      const flushRes = await optionsPage.evaluate(
        () => chrome.runtime.sendMessage({ type: "cb:queue-flush" }) as Promise<any>,
      );
      assert.equal(flushRes.ok, true);
      assert.equal(flushRes.sent, 1);
      assert.equal(flushRes.ops.length, 0);
      const otherLeft = await optionsPage.evaluate(async (otherKey) => {
        return new Promise<number>((resolve, reject) => {
          const req = indexedDB.open("cloudbookmark-queue");
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("ops", "readonly");
            const all = tx.objectStore("ops").getAll();
            all.onsuccess = () => {
              const n = (all.result || []).filter(
                (x: any) => x.accountKey === otherKey,
              ).length;
              db.close();
              resolve(n);
            };
            all.onerror = () => reject(all.error);
          };
          req.onerror = () => reject(req.error);
        });
      }, otherAcctKey);
      assert.equal(otherLeft, 1);
      // Flush again: no duplicates
      const flushAgain = await optionsPage.evaluate(
        () => chrome.runtime.sendMessage({ type: "cb:queue-flush" }) as Promise<any>,
      );
      assert.equal(flushAgain.sent, 0);
      await optionsPage.close();
      // Side panel loads cleanly
      const sidePanel = await ctx.newPage();
      await sidePanel.goto("chrome-extension://" + id + "/sidepanel.html");
      await sidePanel.getByText("CloudBookmark 侧栏").waitFor();
      await sidePanel.close();
      // On-page highlight bridge test via background message
      const hlUrl = base + "/health?hl=" + channel;
      const hlRes = await popup.evaluate(
        (u) =>
          chrome.runtime.sendMessage({
            type: "cb:page-highlight",
            url: u,
            title: "扩展划线测试",
            anchor: { exact: "ok", prefix: "", suffix: "", start: 0, end: 2 },
            color: "yellow",
            note: "网页批注",
          }) as Promise<any>,
        hlUrl,
      );
      assert.equal(hlRes.ok, true);
      assert.ok(hlRes.highlightId);
      const lookupRes = await popup.evaluate(
        (u) =>
          chrome.runtime.sendMessage({
            type: "cb:page-lookup",
            url: u,
          }) as Promise<any>,
        hlUrl,
      );
      assert.equal(lookupRes.highlights.length, 1);
      assert.equal(lookupRes.highlights[0].annotations[0].body, "网页批注");
      await popup.evaluate(() =>
        chrome.storage.session.set({
          pending: {
            url: "https://example.org/clip",
            title: "选区",
            note: "摘录文字",
            created: Date.now(),
          },
        }),
      );
      await popup.reload();
      await popup.getByLabel("笔记").waitFor();
      assert.equal(await popup.getByLabel("笔记").inputValue(), "摘录文字");
      await popup.getByText("取消", { exact: true }).click();
      const extra = await ctx.newPage();
      await extra.goto(base + "/health?extra=" + channel);
      // Simulate the permission response only. Query real tabs in this temporary browser window.
      await popup.evaluate(() => {
        Object.defineProperty(chrome.permissions, "request", {
          value: Promise.resolve.bind(Promise,true),
        });
      });
      await popup.getByTitle("更多添加方式").click();
      await popup.getByText("收藏当前窗口", { exact: true }).click();
      await popup.getByText("保存 2 个页面").click();
      await popup.getByText("已收藏 1 个页面，跳过 1 个重复网址").waitFor();
      const sessionInfo = await app.inject({
        method: "POST",
        url: "/api/login",
        payload: { username, password },
      });
      const library = await app.inject({
        url: "/api/library",
        headers: { authorization: "Bearer " + sessionInfo.json().access },
      });
      assert.ok(
        library
          .json()
          .links.some(
            (b: any) =>
              b.title === "扩展保存 " + channel &&
              b.url === base + "/health?source=" + channel,
          ),
      );
      assert.ok(
        library
          .json()
          .links.some((b: any) => b.url === base + "/health?extra=" + channel),
      );
      assert.ok(
        library
          .json()
          .links.some((b: any) => b.url === base + "/health?queued=" + channel),
      );
      console.log(channel, "extension save OK");
    } finally {
      await ctx.close();
    }
  }
} finally {
  await app.close();
  await db.stop();
}


