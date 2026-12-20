import { mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import pg from "pg";
import { sha, changed, transaction } from "./archive.ts";
import { exportHTML } from "../../packages/domain/html.ts";
const tables = [
  "collections",
  "bookmarks",
  "tags",
  "bookmark_tags",
  "documents",
  "highlights",
  "annotations",
];
const valid = /^\d{13}-[0-9a-f-]{36}$/;
async function atomic(path: string, body: string | Buffer) {
  const tmp = path + "." + crypto.randomUUID();
  const f = await open(tmp, "wx", 0o600);
  try {
    await f.writeFile(body);
    await f.sync();
  } finally {
    await f.close();
  }
  await rename(tmp, path);
  if (process.platform !== "win32") {
    const dir = await open(dirname(path), "r");
    try {
      await dir.sync();
    } catch (e: any) {
      if (e.code !== "EINVAL") throw e;
    } finally {
      await dir.close();
    }
  }
}
export class Backup {
  constructor(
    readonly pool: pg.Pool,
    readonly root: string,
  ) {}
  get versions() {
    return join(this.root, "versions");
  }
  async list() {
    await mkdir(this.versions, { recursive: true });
    return (await readdir(this.versions))
      .filter((x) => valid.test(x))
      .sort()
      .reverse();
  }
  async snapshot(c: pg.PoolClient) {
    const revision = (await c.query("select revision from owner_account"))
      .rows[0]?.revision;
    if (!revision) throw Error("未初始化");
    const data: any = { format: 1, revision };
    for (const t of tables)
      data[t] = (await c.query("select * from " + t)).rows;
    const id = Date.now() + "-" + crypto.randomUUID(),
      stage = join(this.versions, "." + id);
    await mkdir(stage, { recursive: true });
    const objects = join(this.root, "objects");
    await mkdir(objects, { recursive: true });
    for (const digest of new Set<string>(
      data.documents.map((d: any) => d.digest).filter(Boolean),
    )) {
      if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("对象标识无效");
      const file = join(objects, digest);
      if (
        await readFile(file).then(
          (b) => sha(b) === digest,
          () => false,
        )
      )
        continue;
      const bytes = (
        await c.query("select data from blobs where digest=$1", [digest])
      ).rows[0]?.data;
      if (!bytes || sha(bytes) !== digest) throw Error("对象校验失败");
      await atomic(file, bytes);
    }
    const tagNames = new Map(data.tags.map((t: any) => [t.id, t.name]));
    const links = data.bookmarks.map((b: any) => ({
      ...b,
      tags: data.bookmark_tags
        .filter((bt: any) => bt.bookmark === b.id)
        .map((bt: any) => tagNames.get(bt.tag)),
    }));
    const json = JSON.stringify(data),
      html = exportHTML(data.collections, links);
    await atomic(join(stage, "library.json"), json);
    await atomic(join(stage, "bookmarks.html"), html);
    await atomic(
      join(stage, "manifest.json"),
      JSON.stringify({
        id,
        revision,
        json: sha(json),
        html: sha(html),
        count: links.length,
      }),
    );
    await rename(stage, join(this.versions, id));
    await atomic(join(this.root, "latest.html"), html);
    await atomic(join(this.root, "latest.json"), json);
    await atomic(join(this.root, "CURRENT"), id);
    await c.query(
      "update owner_account set backed_up=revision,backup_time=now(),backup_due=null,dirty_since=null,backup_error=null",
    );
    return id;
  }
  async publish(force = false) {
    try {
      const id = await transaction(this.pool, async (c) => {
        const locked = (
          await c.query(
            "select pg_try_advisory_xact_lock(hashtext('cloudbookmark-backup')) ok",
          )
        ).rows[0]?.ok;
        if (!locked) return;
        const state = (
          await c.query("select backup_due<=now() due from owner_account")
        ).rows[0];
        if (!state || (!force && !state.due)) return;
        return this.snapshot(c);
      });
      if (id) await this.prune();
      return id;
    } catch (e: any) {
      await this.pool.query("update owner_account set backup_error=$1", [
        e.message.slice(0, 250),
      ]);
      throw e;
    }
  }
  private async prune() {
    const ids = await this.list(),
      keep = new Set(
        ids.slice(0, Math.max(2, Number(process.env.KEEP_RECENT || 20))),
      );
    for (const [ms, n] of [
      [3600000, Number(process.env.KEEP_HOURLY || 48)],
      [86400000, Number(process.env.KEEP_DAILY || 30)],
    ]) {
      const seen = new Set();
      for (const id of ids) {
        const bucket = Math.floor(Number(id.slice(0, 13)) / ms);
        if (!seen.has(bucket) && seen.size < n) {
          keep.add(id);
          seen.add(bucket);
        }
      }
    }
    keep.add(await readFile(join(this.root, "CURRENT"), "utf8"));
    for (const id of ids)
      if (!keep.has(id)) await rm(join(this.versions, id), { recursive: true });
  }
  async check(id: string) {
    if (!valid.test(id)) throw Error("版本编号无效");
    const path = join(this.versions, id);
    const m = JSON.parse(await readFile(join(path, "manifest.json"), "utf8"));
    const json = await readFile(join(path, "library.json"), "utf8");
    if (
      m.id !== id ||
      m.json !== sha(json) ||
      m.html !== sha(await readFile(join(path, "bookmarks.html")))
    )
      throw Error("快照校验失败");
    const data = JSON.parse(json);
    if (data.format !== 1 || data.bookmarks.length !== m.count)
      throw Error("格式错误");
    for (const b of data.bookmarks)
      if (!["http:", "https:"].includes(new URL(b.url).protocol))
        throw Error("无效网址");
    for (const d of data.documents)
      if (
        d.digest &&
        (!/^[a-f0-9]{64}$/.test(d.digest) ||
          sha(await readFile(join(this.root, "objects", d.digest))) !==
            d.digest)
      )
        throw Error("文件损坏");
    return data;
  }
  private async loadTables(
    c: pg.PoolClient,
    data: any,
    baseRevision: string | number,
  ) {
    await c.query("select pg_advisory_xact_lock(hashtext('cloudbookmark-backup'))");
    await c.query(
      "truncate requests,bookmark_tags,tags,annotations,highlights,documents,bookmarks,collections,link_checks",
    );
    for (const t of tables) {
      if (t === "documents") await c.query("delete from documents");
      if (t === "bookmarks")
        for (const b of data.bookmarks)
          b.version = Number(baseRevision) + Number(b.version) + 1;
      await c.query(
        "insert into " +
          t +
          " select * from jsonb_populate_recordset(null::" +
          t +
          ",$1)",
        [JSON.stringify(data[t])],
      );
    }
    for (const d of data.documents)
      if (d.digest) {
        const bytes = await readFile(join(this.root, "objects", d.digest));
        if (sha(bytes) !== d.digest) throw Error("文件校验失败");
        await c.query(
          "insert into blobs values ($1,$2) on conflict(digest) do update set data=excluded.data",
          [d.digest, bytes],
        );
      }
    const count = (
      await c.query(
        "with recursive tree as (select id from collections where parent is null union all select c.id from collections c join tree on c.parent=tree.id) select count(*) n from tree",
      )
    ).rows[0].n;
    if (Number(count) !== data.collections.length) throw Error("合集结构异常");
  }
  async restore(id: string, revision: string) {
    return transaction(this.pool, async (c) => {
      await c.query("select pg_advisory_xact_lock(hashtext('cloudbookmark-backup'))");
      const row = (await c.query("select revision from owner_account")).rows[0];
      if (!row || row.revision !== revision)
        throw Error("数据已变化，请刷新后重试");
      const data = await this.check(id);
      const safety = await this.snapshot(c);
      await this.loadTables(c, data, revision);
      await changed(c, "restore-library");
      return { safety };
    });
  }
  // Disaster recovery into an empty database / fresh volume: no prior library
  // exists, so there is nothing to snapshot; bootstrap the owner account instead.
  async restoreFresh(id: string, admin: { username: string; passwordHash: string }) {
    return transaction(this.pool, async (c) => {
      await c.query("select pg_advisory_xact_lock(hashtext('cloudbookmark-backup'))");
      if ((await c.query("select 1 from owner_account")).rowCount)
        throw Error("目标库已有管理员，请使用普通恢复");
      const data = await this.check(id);
      await c.query(
        "insert into owner_account(id,username,password_hash,revision) values(1,$1,$2,$3)",
        [admin.username, admin.passwordHash, data.revision],
      );
      await this.loadTables(c, data, data.revision);
      await c.query("delete from sessions");
      await changed(c, "restore-library");
      return { revision: Number(data.revision) + 1, bookmarks: data.bookmarks.length };
    });
  }
}
