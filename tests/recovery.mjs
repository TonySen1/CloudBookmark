// Run via stdin inside the built app container. Uses two isolated databases.
import assert from "node:assert/strict";
import pg from "pg";
import { createApp } from "./apps/api/app.ts";
import { Backup } from "./apps/api/backup.ts";
import { restoreFromBackup } from "./apps/api/restore-cli.ts";
import { archiveNext, publicAddress, extract } from "./apps/api/archive.ts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const suffix = crypto.randomUUID().replaceAll("-", "");
const root = (process.env.BACKUP_DIR = join("/backups", "test-" + suffix));
process.env.WORKER_ENABLED = "true";
process.env.ARCHIVE_ENABLED = "false";
process.env.BACKUP_DEBOUNCE_MS = "100";
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
await admin.connect();
const creds = { username: "test", password: crypto.randomUUID() };
let pool, app, token;
async function call(route, body, status = 200) {
  const r = await app.inject({
    url: "/api/" + route,
    method: body ? "POST" : "GET",
    payload: body,
    headers: {
      ...(token ? { authorization: "Bearer " + token } : {}),
      "idempotency-key": crypto.randomUUID(),
    },
  });
  assert.equal(r.statusCode, status, route + " " + r.body.slice(0, 120));
  return route.startsWith("file/") || route === "export"
    ? r.rawPayload
    : r.json();
}
async function start(name) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = "/" + name;
  await admin.query("create database " + name);
  pool = new pg.Pool({ connectionString: url.href });
  app = await createApp(url.href, crypto.randomUUID());
  token = (await call("setup", creds)).access;
}
try {
  await start("test_a_" + suffix);
  assert.equal(publicAddress("127.0.0.1"), false);
  assert.equal(publicAddress("169.254.169.254"), false);
  assert.equal(publicAddress("::ffff:127.0.0.1"), false);
  assert.equal(
    extract(
      "<html><body><article>离线正文</article><script>bad()</script></body></html>",
      "https://example.org",
    ).body,
    "离线正文",
  );
  const folder = await call("collections", { title: "测试" });
  const sub1 = await call("collections", { title: "子合集一", parent: folder.id });
  const sub2 = await call("collections", { title: "子合集二", parent: folder.id });
  const sibling = await call("collections", { title: "同级合集" });
  // 多合集排序：防环、子合集调换顺序、顶层合集上下移动
  assert.deepEqual(
    await call("arrange", { id: folder.id, target: sub2.id, place: "inside" }, 409),
    { message: "不能将合集移至自身或其子合集下" },
  );
  assert.deepEqual(
    await call("arrange", { id: sub1.id, target: sub1.id, place: "after" }, 400),
    { message: "无效的移动位置" },
  );
  await call("arrange", { id: sub1.id, target: sub2.id, place: "after" });
  await call("arrange", { id: sibling.id, target: folder.id, place: "before" });
  await call("arrange", { id: folder.id, target: sibling.id, place: "after" });
  const flat = (await call("library")).folders;
  const childrenOf = (parent) =>
    flat.filter((f) => f.parent === parent).map((f) => f.title);
  assert.deepEqual(childrenOf(null), ["同级合集", "测试"]);
  assert.deepEqual(childrenOf(folder.id), ["子合集二", "子合集一"]);
  const order = flat.map((f) => [f.id, f.title, f.parent]);
  const html = (await call("export")).toString();
  assert.ok(html.indexOf("<DT><H3>同级合集</H3>") < html.indexOf("<DT><H3>测试</H3>"));
  assert.ok(html.indexOf("<DT><H3>子合集二</H3>") < html.indexOf("<DT><H3>子合集一</H3>"));
  const b = await call("bookmarks", {
    url: "http://127.0.0.1/",
    title: "云端",
    collection: folder.id,
    tags: ["资料"],
  });
  await archiveNext(pool);
  await call("archive/retry-fake-ip", {}, 400);
  await call("star", { id: b.id, version: 1, favorite: true });
  await call("remind", {
    id: b.id,
    version: 2,
    at: "2027-03-04T05:06:07.000Z",
  });
  assert.match((await call("docs/" + b.id))[0].error, /非公网/);
  if (process.env.TEST_PUBLIC === "1") {
    const page = await call("bookmarks", {
      url: "https://example.com/",
      title: "archive-test",
    });
    await archiveNext(pool);
    let doc = (await call("docs/" + page.id))[0];
    if (["已阻止非公网地址", "代理返回 Fake-IP"].includes(doc.error)) {
      await call("retry", { id: doc.id, doh: true });
      await archiveNext(pool);
      doc = (await call("docs/" + page.id))[0];
    }
    console.log("public archive", doc.state, doc.error, doc.title);
    assert.ok(doc.title === "Example Domain" && doc.body.length > 20);
    assert.ok((await call("search", { q: "documentation" })).includes(page.id));
  }
  const img = Buffer.from("89504e470d0a1a0a", "hex");
  await call("upload", {
    id: b.id,
    name: "test.png",
    data: img.toString("base64"),
  });
  const pdf = Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj\n4 0 obj << /Length 48 >> stream\nBT /F1 12 Tf 10 10 Td (CloudRecovery) Tj ET\nendstream\nendobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\ntrailer << /Root 1 0 R /Size 6 >>\n%%EOF",
  );
  await call("upload", {
    id: b.id,
    name: "test.pdf",
    data: pdf.toString("base64"),
  });
  await archiveNext(pool);
  console.log((await call("docs/" + b.id)).map((d) => [d.state, d.error]));
  assert.deepEqual(await call("search", { q: "资料 cloudrecovery" }), [b.id]);
  // 高亮与批注随备份保存并可被搜索
  const article = "归档正文：云端锚点与后续内容。";
  const docId = (
    await pool.query(
      "select id from documents where bookmark=$1 and url is not null limit 1",
      [b.id],
    )
  ).rows[0].id;
  await pool.query("update documents set body=$1 where id=$2", [
    article,
    docId,
  ]);
  const at = article.indexOf("云端锚点");
  const hl = await call("highlight", {
    bookmark: b.id,
    document: docId,
    exact: "云端锚点",
    prefix: article.slice(0, at),
    suffix: article.slice(at + 4),
    start: at,
    end: at + 4,
    color: "green",
  });
  await call("annotations", {
    highlight: hl.id,
    body: "恢复后保留的批注",
  });
  assert.deepEqual(await call("search", { q: "恢复后保留的批注" }), [b.id]);
  await new Promise((r) => setTimeout(r, 1700));
  const state = await call("backups");
  console.log("backup", state.backup_error, state.backed_up, state.revision);
  assert.equal(state.backed_up, state.revision);
  const id = state.versions[0];
  assert.ok(id);
  assert.match(await readFile(join(root, "latest.html"), "utf8"), /云端/);
  await app.close();
  await pool.end();
  await start("test_b_" + suffix);
  // Stale rows whose FK references bookmarks must not block restore; diagnostics are cleared.
  const staleId = crypto.randomUUID();
  await pool.query(
    "insert into bookmarks(id,url,title) values($1,$2,$3)",
    [staleId, "https://stale.example/", "待恢复覆盖"],
  );
  await pool.query(
    "insert into link_checks(bookmark,url,state,kind,streak) values($1,$2,'broken','notfound',2)",
    [staleId, "https://stale.example/"],
  );
  const staleDoc = (
    await pool.query(
      "select id from documents where bookmark=$1 and url is not null limit 1",
      [staleId],
    )
  ).rows[0].id;
  const staleHl = (
    await pool.query(
      "insert into highlights(bookmark,document,exact,color) values($1,$2,'待覆盖','pink') returning id",
      [staleId, staleDoc],
    )
  ).rows[0].id;
  await pool.query(
    "insert into annotations(highlight,body) values($1,'待覆盖批注')",
    [staleHl],
  );
  await call("backups/restore", {
    password: creds.password,
    id,
    revision: "0",
  });
  assert.equal(
    (await call("library")).links.find((x) => x.id === b.id && x.favorite)
      .collection,
    folder.id,
  );
  // 恢复后合集位置与嵌套顺序保持一致
  assert.deepEqual(
    (await call("library")).folders.map((f) => [f.id, f.title, f.parent]),
    order,
  );
  const folderRow = (
    await pool.query("select id,parent,position_index from collections")
  ).rows;
  assert.deepEqual(
    Object.fromEntries(
      folderRow.map((r) => [r.id, [r.parent, r.position_index]]),
    ),
    {
      [folder.id]: [null, 2],
      [sibling.id]: [null, 1],
      [sub1.id]: [folder.id, 2],
      [sub2.id]: [folder.id, 1],
    },
  );
  assert.deepEqual(await call("search", { q: "资料 cloudrecovery" }), [b.id]);
  const file = (await call("docs/" + b.id)).find((d) => d.title === "test.png");
  assert.deepEqual(await call("file/" + file.id), img);
  assert.equal(
    (await call("library")).links.find((x) => x.id === b.id).remind_at,
    "2027-03-04T05:06:07.000Z",
  );
  assert.match(
    await readFile(join(root, "versions", id, "bookmarks.html"), "utf8"),
    /DATA-REMIND-AT="2027-03-04T05:06:07.000Z"/,
  );
  assert.equal(
    (await pool.query("select count(*)::int n from link_checks")).rows[0].n,
    0,
  );
  assert.equal(
    (
      await pool.query("select count(*)::int n from bookmarks where id=$1", [
        staleId,
      ])
    ).rows[0].n,
    0,
  );
  const restored = await call("highlights/" + b.id);
  assert.equal(restored.items.length, 1);
  assert.equal(restored.items[0].exact, "云端锚点");
  assert.equal(restored.items[0].color, "green");
  assert.equal(restored.items[0].annotations.length, 1);
  assert.equal(restored.items[0].annotations[0].body, "恢复后保留的批注");
  assert.deepEqual(await call("search", { q: "恢复后保留的批注" }), [b.id]);
  assert.equal(
    (await pool.query("select count(*)::int n from highlights")).rows[0].n,
    1,
  );
  assert.equal(
    (await pool.query("select count(*)::int n from annotations")).rows[0].n,
    1,
  );
  // Fresh-volume disaster restore: refuses a corrupt CURRENT without silent
  // fallback, supports dry-run, bootstraps the admin and republishes a verified snapshot.
  const freshName = "test_c_" + suffix;
  await admin.query("create database " + freshName);
  const urlC = new URL(process.env.DATABASE_URL);
  urlC.pathname = "/" + freshName;
  const freshPool = new pg.Pool({ connectionString: urlC.href });
  let appC;
  try {
    const libraryPath = join(root, "versions", id, "library.json");
    const originalLibrary = await readFile(libraryPath, "utf8");
    await writeFile(libraryPath, "broken");
    const currentBefore = await readFile(join(root, "CURRENT"), "utf8");
    await writeFile(join(root, "CURRENT"), id);
    await assert.rejects(
      () => restoreFromBackup(freshPool, root, { env: {}, log: () => {} }),
      /当前版本 .* 校验失败：.*最近的完整版本：.*落后约 \d+ 个变更.*未自动回退/,
    );
    await writeFile(join(root, "CURRENT"), currentBefore);
    await writeFile(libraryPath, originalLibrary);
    const env = {
      RESTORE_ADMIN_USER: "恢复管理员",
      RESTORE_ADMIN_PASSWORD: "recover-pass-1234",
    };
    const dry = await restoreFromBackup(freshPool, root, {
      id,
      env,
      log: () => {},
    });
    assert.equal(dry.applied, false);
    assert.equal(dry.mode, "fresh");
    assert.equal(dry.bookmarks, 1);
    assert.equal(dry.highlights, 1);
    assert.equal(dry.annotations, 1);
    assert.equal(
      (
        await freshPool.query(
          "select count(*)::int n from owner_account",
        )
      ).rows[0].n,
      0,
    );
    await assert.rejects(
      () =>
        restoreFromBackup(freshPool, root, {
          id,
          apply: true,
          env: { RESTORE_ADMIN_USER: "恢复管理员", RESTORE_ADMIN_PASSWORD: "short" },
          log: () => {},
        }),
      /至少 10 位/,
    );
    const applied = await restoreFromBackup(freshPool, root, {
      id,
      apply: true,
      env,
      log: () => {},
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.fresh, true);
    assert.ok(applied.published);
    assert.equal(applied.revision, Number(dry.revision) + 1);
    const owner = (
      await freshPool.query(
        "select username,revision,backed_up,backup_error,dirty_since from owner_account",
      )
    ).rows[0];
    assert.equal(owner.username, "恢复管理员");
    assert.equal(Number(owner.revision), applied.revision);
    assert.equal(Number(owner.backed_up), applied.revision);
    assert.equal(owner.dirty_since, null);
    assert.equal(owner.backup_error, null);
    const restoredBookmark = (
      await freshPool.query(
        "select id,collection,starred,remind_at from bookmarks where id=$1 and trashed is null",
        [b.id],
      )
    ).rows[0];
    assert.ok(restoredBookmark);
    assert.equal(restoredBookmark.collection, folder.id);
    assert.equal(restoredBookmark.starred, true);
    assert.equal(
      restoredBookmark.remind_at.toISOString(),
      "2027-03-04T05:06:07.000Z",
    );
    assert.equal(
      (await freshPool.query("select count(*)::int n from collections")).rows[0].n,
      4,
    );
    assert.equal(
      (await freshPool.query("select count(*)::int n from highlights")).rows[0].n,
      1,
    );
    assert.equal(
      (await freshPool.query("select count(*)::int n from annotations")).rows[0].n,
      1,
    );
    assert.deepEqual(
      (await freshPool.query("select data from blobs")).rows[0].data,
      img,
    );
    const verified = await new Backup(freshPool, root).check(applied.published);
    assert.equal(verified.bookmarks.length, 1);
    assert.equal(verified.highlights.length, 1);
    assert.equal(verified.annotations.length, 1);
    appC = await createApp(urlC.href, crypto.randomUUID());
    const login = await appC.inject({
      method: "POST",
      url: "/api/login",
      payload: { username: "恢复管理员", password: "recover-pass-1234" },
      headers: { "content-type": "application/json" },
    });
    assert.equal(login.statusCode, 200, login.body);
    const tokenC = login.json().access;
    const libRes = await appC.inject({
      url: "/api/library",
      headers: { authorization: "Bearer " + tokenC },
    });
    assert.equal(libRes.statusCode, 200);
    assert.equal(
      libRes.json().links.filter((x) => !x.trashed && x.id === b.id).length,
      1,
    );
    const hlRes = await appC.inject({
      url: "/api/highlights/" + b.id,
      headers: { authorization: "Bearer " + tokenC },
    });
    assert.equal(hlRes.json().items.length, 1);
    console.log(
      "Fresh restore",
      applied.id,
      applied.bookmarks,
      applied.highlights,
      applied.annotations,
    );
  } finally {
    await appC?.close();
    await freshPool.end();
  }
  await writeFile(join(root, "versions", id, "library.json"), "broken");
  await assert.rejects(new Backup(pool, root).check(id), /校验失败/);
  console.log("Recovered into fresh database. Corruption detected.");
} finally {
  await app?.close();
  await pool?.end();
  for (const prefix of ["test_a_", "test_b_", "test_c_"])
    await admin.query("drop database if exists " + prefix + suffix);
  await admin.end();
}
