import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPostgres } from "../scripts/postgres.ts";
import { createApp } from "../apps/api/app.ts";
import { parseHTML } from "../packages/domain/html.ts";
import pg from "pg";
test("M1 PostgreSQL integration", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "cb-unit-"));
  const db = await startPostgres(root, crypto.randomUUID(), 55441);

  const app = await createApp(db.url, crypto.randomUUID());
  t.after(async () => {
    await app.close();
    await db.stop();
  });
  let token = "";
  async function call(
    name: string,
    payload?: object,
    status = 200,
    key = crypto.randomUUID(),
  ) {
    const res = await app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/" + name,
      payload,
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        "idempotency-key": key,
      },
    });
    assert.equal(res.statusCode, status, name + " " + res.body.slice(0, 120));
    return name === "export" ? res.body : res.json();
  }
  const creds = { username: "测试", password: crypto.randomUUID() };
  await t.test("browser protections cover success and authentication errors", async () => {
    for (const [url, status] of [["/health/live", 200], ["/api/library", 401]] as const) {
      const response = await app.inject({ url });
      assert.equal(response.statusCode, status);
      const headers = response.headers;
      assert.equal(headers["referrer-policy"], "no-referrer");
      assert.equal(headers["permissions-policy"], "camera=(), microphone=(), geolocation=()");
      assert.equal(headers["cache-control"], "no-store");
      const policy = String(headers["content-security-policy"]).split("; ");
      for (const directive of [
        "default-src 'none'", "script-src 'self'", "connect-src 'self'",
        "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'",
        "form-action 'self'", "frame-src blob:", "media-src blob:",
      ]) assert.ok(policy.includes(directive), directive);
    }
  });
  await t.test("private library and single owner", async () => {
    const live = await app.inject({ url: "/health/live" });
    assert.equal(live.statusCode, 200);
    assert.deepEqual(live.json(), { ok: true });
    const ready = await app.inject({ url: "/health/ready" });
    assert.equal(ready.statusCode, 200);
    assert.deepEqual(ready.json(), { ok: true });
    await call("library", undefined, 401);
    const session = await call("setup", creds);
    await call("setup", creds, 409);
    await call("login", { ...creds, password: "wrong" }, 401);
    token = (await call("refresh", { refresh: session.refresh })).access;
    await call("refresh", { refresh: session.refresh }, 401);
  });
  await t.test("password changes revoke other sessions but username changes do not", async () => {
    const otherDevice = await call("login", creds);
    const currentDevice = await call("login", creds);
    const currentPassword = creds.password;
    const username = creds.username + "-renamed";
    token = currentDevice.access;
    assert.deepEqual(await call("account", { username, currentPassword }), {
      ok: true,
      username,
    });
    token = otherDevice.access;
    await call("library");
    token = currentDevice.access;
    await call("account", { username: creds.username, currentPassword });

    const newPassword = crypto.randomUUID();
    await call("account", { currentPassword, newPassword });
    token = otherDevice.access;
    await call("library", undefined, 401);
    await call("refresh", { refresh: otherDevice.refresh }, 401);
    token = currentDevice.access;
    await call("library");
    const rotated = await call("refresh", { refresh: currentDevice.refresh });
    assert.notEqual(rotated.refresh, currentDevice.refresh);
    token = rotated.access;
    await call("account", { currentPassword: newPassword, newPassword: currentPassword });
  });
  const p = await call("collections", { title: "工作" }),
    c = await call("collections", { title: "资料", parent: p.id });
  await t.test("tree cycle and parent deletion rejected", async () => {
    await call("collections", { ...p, title: "工作", parent: c.id }, 409);
    await call("remove-folder", p, 409);
  });
  const b = {
    title: "中文 & <HTML>",
    url: "https://example.org/?a=1&b=2",
    tags: ["React", "react", "笔记"],
    note: 'a "quote"',
    icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    collection: c.id,
  };
  const key = crypto.randomUUID();
  await t.test("concurrent replay and unsafe URLs", async () => {
    const [x, y] = await Promise.all([
      call("bookmarks", b, 200, key),
      call("bookmarks", b, 200, key),
    ]);
    assert.deepEqual(x, y);
    await call("bookmarks", { ...b, title: "conflict" }, 409, key);
    await call("bookmarks", { url: "javascript:alert()" }, 400);
  });
  await t.test("HTML roundtrip and invalid URL skip", async () => {
    const html = await call("export"),
      parsed = parseHTML(html);
    assert.equal(parsed.folders.length, 2);
    assert.equal(parsed.folders[1].parent, parsed.folders[0].id);
    assert.equal(parsed.links[0].title, b.title);
    assert.equal(parsed.links[0].note, b.note);
    assert.equal(parsed.links[0].icon, b.icon);
    assert.equal(
      parseHTML(
        '<A HREF="https://example.org/" ICON_URI="/icons/site.ico">a</A>',
      ).links[0].icon,
      "https://example.org/icons/site.ico",
    );
    assert.equal(
      parseHTML('<A HREF="https://example.org/" ICON="javascript:bad()">x</A>')
        .links[0].icon,
      null,
    );
    assert.equal(parsed.links[0].tags?.length, 2);
    assert.equal(parsed.links[0].collection, parsed.folders[1].id);
    assert.deepEqual(
      await call("import", { html: html + '<A HREF="file:///c:/">x</A>' }),
      { count: 1, skipped: 1 },
    );
  });
  await t.test("move, conflict, trash and restore", async () => {
    const lib = await call("library");
    assert.equal(lib.links.length, 2);
    assert.ok(lib.links.every((l: any) => l.icon === b.icon));
    const target = lib.links.find((v: any) => v.collection === c.id);
    await call("bookmarks", { ...target, collection: null });
    await call("bookmarks", target, 409);
    await call("trash", { ...target, version: 2 });
    assert.equal(parseHTML(await call("export")).links.length, 1);
    await call("restore", { ...target, version: 3 });
    assert.equal(parseHTML(await call("export")).links.length, 2);
  });
  await t.test("transactional change tracking", async () => {
    const client = new pg.Client({ connectionString: db.url });
    await client.connect();
    try {
      const row = (
        await client.query(
          "select revision,backup_due,(select count(*) from changes) n from owner_account",
        )
      ).rows[0];
      assert.equal(row.revision, "7");
      assert.equal(row.n, row.revision);
      assert.ok(row.backup_due);
    } finally {
      await client.end();
    }
  });
  await t.test(
    "imported metadata, archive status and reversible stars",
    async () => {
      const a = (await call("library")).links[0];
      const conn = new pg.Client({ connectionString: db.url });
      await conn.connect();
      try {
        await conn.query("update bookmarks set raindrop=$1 where id=$2", [
          {
            id: "1",
            excerpt: "源摘要",
            favorite: true,
            cover: "https://example.org/a.png",
          },
          a.id,
        ]);
      } finally {
        await conn.end();
      }
      const read = async () =>
        (await call("library")).links.find((b: any) => b.id === a.id);
      const b = await read();
      assert.equal(b.favorite, true);
      assert.equal(b.summary, "源摘要");
      assert.equal(b.cover, "https://example.org/a.png");
      assert.equal(b.archive, "queued");
      await call("star", { id: b.id, version: b.version, favorite: false });
      assert.equal((await read()).favorite, false);
      await call("star", { id: b.id, version: b.version, favorite: true }, 409);
    },
  );
  await t.test("conservative Fake-IP eligibility", async () => {
    const { retryCandidate, fakeIP, publicAddress } =
      await import("../apps/api/archive.ts");
    for (const u of [
      "http://localhost/",
      "http://192.168.2.2/",
      "http://server.local/",
      "https://example.org/logout",
      "http://[::1]/",
      "https://example.org/?token=123",
      "https://example.org:1010/",
    ])
      assert.equal(retryCandidate(u), false);
    assert.ok(retryCandidate("https://example.org/page"));
    assert.ok(fakeIP("198.18.5.4"));
    assert.ok(fakeIP("198.19.0.2"));
    for (const ip of [
      "198.18.4.5",
      "192.168.1.1",
      "169.254.169.254",
      "::ffff:127.0.0.1",
      "::1",
    ])
      assert.equal(publicAddress(ip), false);
  });
  await t.test(
    "batch atomicity, tag merging, collection arrangement and windows",
    async () => {
      const lib = async () => await call("library");
      const items = (await lib()).links.map(({ id, version }: any) => ({
        id,
        version,
      }));
      await call(
        "batch",
        { items: [items[0], { ...items[1], version: 999 }], op: "trash" },
        409,
      );
      assert.ok((await lib()).links.every((b: any) => !b.trashed));
      for (const [op, args] of [
        ["move", { collection: c.id }],
        ["add-tags", { tags: ["new", "NEW"] }],
        ["remove-tags", { tags: ["react"] }],
        ["trash", {}],
        ["restore", {}],
      ] as const) {
        await call("batch", { op, items, ...args });
        items.forEach((b: any) => b.version++);
        const x = await lib();
        assert.ok(
          x.links.every(
            (b: any) =>
              b.collection === c.id && !!b.trashed === (op === "trash"),
          ),
        );
      }
      assert.ok(
        (await lib()).links.every(
          (b: any) => b.tags.includes("new") && !b.tags.includes("React"),
        ),
      );
      await call("arrange", { id: p.id, target: c.id, place: "inside" }, 409);
      await call("arrange", { id: c.id, target: p.id, place: "before" });
      assert.equal((await lib()).folders[0].id, c.id);
      await call("arrange", { id: c.id, target: p.id, place: "inside" });
      assert.equal(
        (await lib()).folders.find((x: any) => x.id === c.id).parent,
        p.id,
      );
      const tabs = [
        { url: "https://a.example/" },
        { url: "https://b.example/" },
        { url: "https://a.example/" },
      ];
      assert.deepEqual(await call("save-tabs", { tabs, collection: p.id }), {
        count: 2,
        skipped: 1,
      });
      assert.deepEqual(await call("save-tabs", { tabs, collection: p.id }), {
        count: 0,
        skipped: 3,
      });
      assert.deepEqual(
        (await lib()).links.slice(0, 2).map((x: any) => x.url),
        ["https://a.example/", "https://b.example/"],
      );
    },
  );
  await t.test("canonical URL keys and link check classes", async () => {
    const { canonicalUrl } = await import("../packages/domain/url.ts");
    const { classify } = await import("../apps/api/maintenance.ts");
    assert.equal(
      canonicalUrl("https://www.Example.org/a/b/?utm_source=x&b=2&a=1#top"),
      "https://example.org/a/b?a=1&b=2",
    );
    assert.equal(
      canonicalUrl("http://example.org/a/b?a=1&b=2"),
      "https://example.org/a/b?a=1&b=2",
    );
    assert.equal(canonicalUrl("https://example.org/"), "https://example.org/");
    assert.equal(
      canonicalUrl("https://example.org:8080/x"),
      "https://example.org:8080/x",
    );
    assert.equal(
      canonicalUrl("https://example.org/Case/A"),
      "https://example.org/Case/A",
    );
    assert.equal(canonicalUrl("javascript:alert(1)"), null);
    assert.deepEqual(classify(204), { kind: "ok", state: "ok" });
    assert.deepEqual(classify(404), { kind: "notfound", state: "broken" });
    assert.deepEqual(classify(503), { kind: "server", state: "broken" });
    assert.deepEqual(classify(403), { kind: "auth", state: "limited" });
    assert.deepEqual(classify(429), { kind: "ratelimit", state: "limited" });
    assert.deepEqual(classify(undefined, Error("已阻止非公网地址")), {
      kind: "blocked",
      state: "blocked",
    });
    assert.deepEqual(
      classify(
        undefined,
        Object.assign(Error("The operation was aborted due to timeout"), {
          name: "TimeoutError",
        }),
      ),
      { kind: "timeout", state: "broken" },
    );
    assert.deepEqual(classify(undefined, Error("connect ECONNREFUSED")), {
      kind: "network",
      state: "broken",
    });
  });
  await t.test("duplicate groups, merge and dead-link checks", async () => {
    const a = await call("bookmarks", {
      url: "https://www.example.net/page/?utm_source=news&b=2&a=1#part",
      title: "重复甲",
      tags: ["共同", "甲"],
      note: "甲的笔记",
    });
    const b2 = await call("bookmarks", {
      url: "http://example.net/page?a=1&b=2",
      title: "重复乙",
      tags: ["共同", "乙"],
      note: "乙的笔记",
    });
    await call("star", { id: b2.id, version: 1, favorite: true });
    const other = await call("bookmarks", {
      url: "https://other.example/",
      title: "非重复",
    });
    const group = (await call("duplicates")).groups.find((g: any) =>
      g.items.some((x: any) => x.id === a.id),
    );
    assert.ok(group);
    assert.equal(group.key, "https://example.net/page?a=1&b=2");
    assert.deepEqual(
      group.items.map((x: any) => x.id).sort(),
      [a.id, b2.id].sort(),
    );
    assert.equal(
      group.items.find((x: any) => x.id === b2.id).favorite,
      true,
    );
    await call(
      "merge-duplicates",
      { id: a.id, version: 99, sources: [{ id: b2.id, version: 2 }] },
      409,
    );
    await call(
      "merge-duplicates",
      { id: a.id, version: 1, sources: [{ id: other.id, version: 1 }] },
      400,
    );
    assert.deepEqual(
      await call("merge-duplicates", {
        id: a.id,
        version: 1,
        sources: [{ id: b2.id, version: 2 }],
      }),
      { id: a.id, count: 1 },
    );
    const lib = await call("library");
    const kept = lib.links.find((x: any) => x.id === a.id);
    const merged = lib.links.find((x: any) => x.id === b2.id);
    assert.equal(kept.note, "甲的笔记\n\n乙的笔记");
    assert.deepEqual([...kept.tags].sort(), ["共同", "甲", "乙"].sort());
    assert.equal(kept.favorite, true);
    assert.equal(kept.version, 2);
    assert.ok(merged.trashed);
    assert.equal(
      (await call("duplicates")).groups.some((g: any) =>
        g.items.some((x: any) => x.id === a.id),
      ),
      false,
    );
    const { checkBatch } = await import("../apps/api/maintenance.ts");
    const pool = new pg.Pool({ connectionString: db.url });
    try {
      const before = (
        await pool.query("select revision from owner_account")
      ).rows[0].revision;
      const statuses: (number | Error)[] = [
        404,
        404,
        200,
        429,
        Error("已阻止非公网地址"),
      ];
      const seen: string[] = [];
      const probe = async (url: string) => {
        seen.push(url);
        const next = statuses.shift()!;
        if (next instanceof Error) throw next;
        return next;
      };
      const progress: any[] = [];
      const read = async () =>
        (
          await pool.query("select * from link_checks where bookmark=$1", [
            a.id,
          ])
        ).rows[0];
      await checkBatch(pool, [a.id], probe, (s) => progress.push(s), 1);
      let row = await read();
      assert.equal(row.kind, "notfound");
      assert.equal(row.state, "broken");
      assert.equal(row.streak, 1);
      assert.equal(row.status, 404);
      await checkBatch(pool, [a.id], probe, () => {}, 1);
      row = await read();
      assert.equal(row.streak, 2);
      assert.equal(progress.at(-1).broken, 1);
      await checkBatch(pool, [a.id], probe, () => {}, 1);
      row = await read();
      assert.equal(row.state, "ok");
      assert.equal(row.streak, 0);
      await checkBatch(pool, [a.id], probe, () => {}, 1);
      row = await read();
      assert.equal(row.kind, "ratelimit");
      assert.equal(row.state, "limited");
      assert.equal(row.streak, 0);
      await checkBatch(pool, [a.id], probe, () => {}, 1);
      row = await read();
      assert.equal(row.state, "blocked");
      assert.equal(row.error, "已阻止非公网地址");
      assert.equal(seen.length, 5);
      assert.equal(
        seen[0],
        "https://www.example.net/page/?utm_source=news&b=2&a=1#part",
      );
      const after = (
        await pool.query("select revision from owner_account")
      ).rows[0].revision;
      assert.equal(after, before);
    } finally {
      await pool.end();
    }
  });
  await t.test("reminders persist, follow edits and export", async () => {
    const when = "2026-12-28T09:30:00.000Z";
    const created = await call("bookmarks", {
      url: "https://remind.example/page",
      title: "提醒书签",
      note: "备注",
      remind_at: when,
    });
    const read = async () =>
      (await call("library")).links.find((x: any) => x.id === created.id);
    assert.equal((await read()).remind_at, when);
    await call("bookmarks", {
      id: created.id,
      version: (await read()).version,
      url: "https://remind.example/page",
      title: "提醒书签改",
      note: "备注",
      tags: [],
      collection: null,
    });
    let row = await read();
    assert.equal(row.remind_at, when);
    assert.equal(row.title, "提醒书签改");
    await call(
      "bookmarks",
      {
        id: created.id,
        version: row.version,
        url: "https://remind.example/page",
        title: "提醒书签改",
        remind_at: "not-a-time",
      },
      400,
    );
    await call("remind", {
      id: created.id,
      version: row.version,
      at: "2027-01-02T03:04:05.000Z",
    });
    row = await read();
    assert.equal(row.remind_at, "2027-01-02T03:04:05.000Z");
    await call("remind", { id: created.id, version: row.version - 1, at: null }, 409);
    await call("remind", { id: created.id, version: row.version }, 400);
    const html = String(await call("export"));
    assert.match(html, /DATA-REMIND-AT="2027-01-02T03:04:05.000Z"/);
    const { parseHTML } = await import("../packages/domain/html.ts");
    assert.equal(
      parseHTML(html).links.find(
        (x: any) => x.url === "https://remind.example/page",
      )!.remind_at,
      "2027-01-02T03:04:05.000Z",
    );
    await call("import", {
      html: '<DL><DT><A HREF="https://import-remind.example/" TAGS="" DATA-REMIND-AT="2027-02-03T04:05:06.000Z">导入提醒</A></DL>',
    });
    const imported = (await call("library")).links.find(
      (x: any) => x.url === "https://import-remind.example/",
    );
    assert.equal(imported.remind_at, "2027-02-03T04:05:06.000Z");
    await call("remind", {
      id: imported.id,
      version: imported.version,
      at: null,
    });
    assert.equal(
      (await call("library")).links.find((x: any) => x.id === imported.id)
        .remind_at,
      null,
    );
    await call("remind", { id: created.id, version: row.version, at: null });
    assert.equal((await read()).remind_at, null);
  });
  await t.test("highlights and annotations relocate across body edits", async () => {
    const { relocate } = await import("../packages/domain/annotations.ts");
    const anchor = {
      exact: "重要段落",
      prefix: "开头",
      suffix: "结尾",
      start: 2,
      end: 6,
    };
    const body = "开头重要段落结尾";
    assert.deepEqual(relocate(body, anchor), {
      start: 2,
      end: 6,
      state: "exact",
    });
    assert.deepEqual(relocate("新增" + body, anchor), {
      start: 4,
      end: 8,
      state: "moved",
    });
    assert.deepEqual(relocate("重要段落 中间 重要段落", anchor).state, "ambiguous");
    assert.deepEqual(
      relocate("开头 引用 丙引用丁 甲引用乙", {
        exact: "引用",
        prefix: "甲",
        suffix: "乙",
        start: 0,
        end: 2,
      }),
      { start: 12, end: 14, state: "moved" },
    );
    assert.deepEqual(relocate("没有那句话", anchor).state, "missing");

    const created = await call("bookmarks", {
      url: "https://notes.example/article",
      title: "批注测试",
    });
    const pool = new pg.Pool({ connectionString: db.url });
    try {
      const text = "开篇说明。这里是需要重点记住的段落，后面还有结尾。";
      const doc = (
        await pool.query(
          "update documents set body=$1,state='ready' where bookmark=$2 returning id",
          [text, created.id],
        )
      ).rows[0];
      const at = text.indexOf("需要重点记住");
      const good = {
        bookmark: created.id,
        document: doc.id,
        exact: "需要重点记住",
        prefix: text.slice(Math.max(0, at - 32), at),
        suffix: text.slice(at + 6, at + 38),
        start: at,
        end: at + 6,
        color: "yellow",
      };
      await call("highlight", { ...good, color: "purple" }, 400);
      await call("highlight", { ...good, end: good.end - 1 }, 400);
      await call("highlight", { ...good, exact: "   " }, 400);
      await call("highlight", { ...good, document: crypto.randomUUID() }, 400);
      const hl = await call("highlight", good);
      assert.ok(hl.id);
      let list = await call("highlights/" + created.id);
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].exact, "需要重点记住");
      assert.equal(list.items[0].color, "yellow");
      assert.equal(list.items[0].url, "https://notes.example/article");
      assert.deepEqual(list.items[0].annotations, []);

      await call("annotations", { highlight: hl.id, body: "   " }, 400);
      await call("annotations", { highlight: hl.id, body: "x".repeat(4001) }, 400);
      await call(
        "annotations",
        { highlight: crypto.randomUUID(), body: "无主批注" },
        400,
      );
      const ann = await call("annotations", {
        highlight: hl.id,
        body: "第一条批注",
      });
      await call(
        "annotations",
        { id: ann.id, version: 9, body: "并发修改" },
        409,
      );
      await call("annotations", {
        id: ann.id,
        version: 1,
        body: "第一条批注（改）",
      });
      list = await call("highlights/" + created.id);
      assert.equal(list.items[0].annotations[0].version, 2);
      assert.equal(list.items[0].annotations[0].body, "第一条批注（改）");

      const moved = text.indexOf("后面");
      await call("highlight", {
        id: hl.id,
        exact: "后面",
        prefix: "",
        suffix: "",
        start: moved,
        end: moved + 2,
        color: "blue",
      });
      await call(
        "highlight",
        { id: crypto.randomUUID(), exact: "x", start: 0, end: 1, color: "blue" },
        404,
      );
      list = await call("highlights/" + created.id);
      assert.equal(list.items[0].exact, "后面");
      assert.equal(list.items[0].color, "blue");

      await call("remove-annotation", { id: ann.id, version: 1 }, 409);
      await call("remove-annotation", { id: ann.id, version: 2 });
      assert.deepEqual(
        (await call("highlights/" + created.id)).items[0].annotations,
        [],
      );
      await call("remove-highlight", { id: hl.id });
      await call("remove-highlight", { id: hl.id }, 404);
      assert.deepEqual((await call("highlights/" + created.id)).items, []);
      assert.equal(
        (
          await pool.query(
            "select count(*)::int n from highlights where bookmark=$1",
            [created.id],
          )
        ).rows[0].n,
        0,
      );
    } finally {
      await pool.end();
    }
  });
  await t.test("worker publishes backups, elects one leader and flushes on close", async () => {
    const { startWorker } = await import("../apps/api/worker.ts");
    const { Backup } = await import("../apps/api/backup.ts");
    const fs = await import("node:fs");
    const fsp = await import("node:fs/promises");
    const workerRoot = mkdtempSync(join(tmpdir(), "cb-worker-"));
    const heartbeat = join(workerRoot, "worker.heartbeat");
    const pool = new pg.Pool({ connectionString: db.url });
    const oldDebounce = process.env.BACKUP_DEBOUNCE_MS;
    const leaderErrors: string[] = [];
    const standbyErrors: string[] = [];
    let leader: ReturnType<typeof startWorker> | undefined;
    let standby: ReturnType<typeof startWorker> | undefined;
    const readState = async () =>
      (
        await pool.query(
          "select revision,backed_up,dirty_since,backup_error from owner_account",
        )
      ).rows[0];
    const waitFor = async (fn: () => Promise<boolean> | boolean) => {
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        if (await fn()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw Error("等待 Worker 超时");
    };
    try {
      process.env.BACKUP_DEBOUNCE_MS = "40";
      leader = startWorker(pool, workerRoot, {
        heartbeatFile: heartbeat,
        onError: (m) => leaderErrors.push(m),
      });
      assert.equal(fs.existsSync(heartbeat), true);
      standby = startWorker(pool, workerRoot, {
        heartbeatFile: join(workerRoot, "standby.heartbeat"),
        onError: (m) => standbyErrors.push(m),
      });
      await waitFor(() => standbyErrors.some((m) => m.includes("standby")));
      await call("bookmarks", {
        url: "https://worker.example/page",
        title: "Worker 自动备份",
      });
      await waitFor(async () => {
        const s = await readState();
        return s.backed_up === s.revision && !s.dirty_since;
      });
      const afterAuto = await readState();
      assert.equal(afterAuto.backup_error, null);
      const ids = await new Backup(pool, workerRoot).list();
      assert.ok(ids.length > 0);
      const snapshot = await new Backup(pool, workerRoot).check(ids[0]);
      assert.ok(
        snapshot.bookmarks.some((b: any) => b.title === "Worker 自动备份"),
      );
      assert.deepEqual(leaderErrors, []);
      await standby.close();
      standby = undefined;
      // A pending change must be flushed by graceful close even before debounce.
      process.env.BACKUP_DEBOUNCE_MS = "60000";
      await call("bookmarks", {
        url: "https://worker.example/flush",
        title: "关闭前刷盘",
      });
      await waitFor(async () => !!(await readState()).dirty_since);
      const dirty = await readState();
      assert.notEqual(dirty.backed_up, dirty.revision);
      await leader.close();
      leader = undefined;
      const flushed = await readState();
      assert.equal(flushed.backed_up, flushed.revision);
      assert.equal(flushed.dirty_since, null);
      const currentId = (
        await fsp.readFile(join(workerRoot, "CURRENT"), "utf8")
      ).trim();
      const verified = await new Backup(pool, workerRoot).check(currentId);
      assert.ok(
        verified.bookmarks.some((b: any) => b.title === "关闭前刷盘"),
      );
    } finally {
      await leader?.close().catch(() => {});
      await standby?.close().catch(() => {});
      if (oldDebounce === undefined) delete process.env.BACKUP_DEBOUNCE_MS;
      else process.env.BACKUP_DEBOUNCE_MS = oldDebounce;
      await pool.end();
    }
  });
  await t.test("lookup returns highlights and highlight auto-resolves document", async () => {
    const url = "https://lookup-hl.example/article";
    const created = await call("bookmarks", { url, title: "划线测试" });
    const hl = await call("highlight", {
      bookmark: created.id,
      exact: "重点句子",
      prefix: "前文",
      suffix: "后文",
      start: 2,
      end: 6,
      color: "green",
    });
    assert.ok(hl.id);
    assert.ok(hl.document);
    await call("annotations", { highlight: hl.id, body: "来自扩展的批注" });
    const looked = await call("lookup", { url });
    assert.equal(looked.item?.id, created.id);
    assert.equal(looked.highlights?.length, 1);
    assert.equal(looked.highlights[0].exact, "重点句子");
    assert.equal(looked.highlights[0].color, "green");
    assert.equal(looked.highlights[0].annotations?.length, 1);
    assert.equal(looked.highlights[0].annotations[0].body, "来自扩展的批注");
    const missed = await call("lookup", { url: "https://lookup-hl.example/none" });
    assert.equal(missed.item, undefined);
    assert.deepEqual(missed.highlights, []);
  });
  await t.test("status version, arrange-bookmarks, account and TOTP 2FA lifecycle", async () => {
    const { totpCode } = await import("../apps/api/totp.ts");
    const status = await call("status");
    assert.equal(status.initialized, true);
    assert.equal(status.version, "0.6.5");

    const a = await call("bookmarks", { url: "https://order.example/1", title: "排序一" });
    const b = await call("bookmarks", { url: "https://order.example/2", title: "排序二" });
    await call("arrange-bookmarks", { ids: [a.id, b.id] });
    const lib = await call("library");
    const idxA = lib.links.findIndex((x: any) => x.id === a.id);
    const idxB = lib.links.findIndex((x: any) => x.id === b.id);
    assert.ok(idxA >= 0 && idxB >= 0 && idxA < idxB);
    const c = await call("bookmarks", { url: "https://order.example/3", title: "新置顶" });
    const lib2 = await call("library");
    const idxC = lib2.links.findIndex((x: any) => x.id === c.id);
    const idxA2 = lib2.links.findIndex((x: any) => x.id === a.id);
    assert.ok(idxC === 0 && idxC < idxA2);

    const acct = await call("account");
    assert.equal(acct.username, creds.username);
    assert.equal(acct.totpEnabled, false);

    const setup = await call("2fa/setup", {});
    assert.ok(setup.secret && setup.otpauthUrl.startsWith("otpauth://totp/"));
    const code = totpCode(setup.secret, Math.floor(Date.now() / 30_000));
    const enabled = await call("2fa/enable", { code });
    assert.equal(enabled.enabled, true);

    const noTotp = await app.inject({
      method: "POST",
      url: "/api/login",
      payload: { username: creds.username, password: creds.password },
    });
    assert.equal(noTotp.statusCode, 401);
    assert.equal(noTotp.json().code, "TOTP_REQUIRED");

    const withTotp = await app.inject({
      method: "POST",
      url: "/api/login",
      payload: { username: creds.username, password: creds.password, totp: code },
    });
    assert.equal(withTotp.statusCode, 200);
    assert.ok(withTotp.json().access);

    const disabled = await call("2fa/disable", { password: creds.password });
    assert.equal(disabled.enabled, false);
  });
  await t.test("revoked access", async () => {
    await call("logout", {});
    await call("library", undefined, 401);
  });
});
