import { features } from "./features.ts";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import rate from "@fastify/rate-limit";
import serve from "@fastify/static";
import { hash, verify } from "@node-rs/argon2";
import pg from "pg";
import { Kysely, PostgresDialect, sql } from "kysely";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import {
  parseHTML,
  siteIcon,
  exportHTML,
  type Folder,
  type Link,
} from "../../packages/domain/html.ts";
import { canonicalUrl } from "../../packages/domain/url.ts";
import { duplicateGroups } from "./maintenance.ts";
import { migrate } from "./schema.ts";
import { generateTotpSecret, otpauthUri, verifyTotp } from "./totp.ts";
const APP_VERSION = "0.6.5";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function fail(message: string, statusCode = 400, code?: string): never {
  throw Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
}
function str(v: unknown) {
  return typeof v === "string" ? v.trim() : "";
}
function required(v: unknown) {
  return str(v) || fail("请填写必填项");
}
function uuid(v: unknown) {
  return /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(str(v))
    ? str(v)
    : fail("无效的编号");
}
function cleanUrl(input: unknown) {
  try {
    const u = new URL(required(input));
    if (["https:", "http:"].includes(u.protocol) && !u.username && !u.password)
      return u.href;
  } catch {}
  fail("请输入有效的 HTTP 或 HTTPS 地址");
}
type DB = Kysely<{}>;
const folders = (db: DB) =>
  sql<Folder>`select id,title,parent from collections order by position_index nulls last,created,title,id`.execute(
    db,
  );
const links = (db: DB, filter = sql`true`) =>
  sql<Link>`select b.*,
 coalesce(b.starred,b.raindrop->>'favorite'='true',false) as favorite,
 coalesce(nullif(b.raindrop->>'excerpt',''),d.summary,'') as summary,
 coalesce(nullif(b.raindrop->>'cover',''),d.cover,'') as cover,
 d.state as archive,d.error as archive_error,coalesce(array_agg(t.name order by t.name) filter(where t.id is not null),'{}') tags from bookmarks b left join documents d on d.bookmark=b.id and d.url=b.url left join bookmark_tags bt on b.id=bt.bookmark left join tags t on bt.tag=t.id where ${filter} group by b.id,d.id order by b.position_index nulls last,b.created desc,b.id`.execute(
    db,
  );

const highlightPalette = ["yellow", "green", "blue", "pink"];
function highlightColor(v: unknown) {
  if (typeof v !== "string" || !highlightPalette.includes(v))
    fail("高亮颜色无效");
  return v;
}
function highlightAnchor(v: any) {
  const exact = typeof v?.exact === "string" ? v.exact : "";
  if (!exact.trim() || exact.length > 4000) fail("选中文字无效");
  const start = Number(v.start),
    end = Number(v.end);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end !== start + exact.length
  )
    fail("选区位置无效");
  const prefix = typeof v.prefix === "string" ? v.prefix.slice(-64) : "",
    suffix = typeof v.suffix === "string" ? v.suffix.slice(0, 64) : "";
  return { exact, prefix, suffix, start, end };
}
function parseRemind(v: unknown): string | null {
  if (v === null || v === "") return null;
  if (typeof v !== "string") fail("提醒时间无效");
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) fail("提醒时间无效");
  return t.toISOString();
}
async function put(db: DB, b: Partial<Link>, id?: string) {
  const url = cleanUrl(b.url),
    title = str(b.title) || new URL(url).hostname,
    note = str(b.note),
    folder = b.collection ? uuid(b.collection) : null,
    hasRemind = Object.prototype.hasOwnProperty.call(b, "remind_at"),
    remind = hasRemind ? parseRemind(b.remind_at) : null;
  let pos: number | null = null;
  if (!id) {
    const m = (
      await sql<{
        m: number | null;
      }>`select min(position_index) as m from bookmarks where trashed is null`.execute(
        db,
      )
    ).rows[0]?.m;
    if (m !== null && m !== undefined) pos = m - 1;
  }
  const result = id
    ? await sql<{
        id: string;
      }>`update bookmarks set icon=case when url=${url} then icon else null end,title=${title},url=${url},note=${note},collection=${folder},remind_at=case when ${hasRemind} then ${remind}::timestamptz else remind_at end,version=version+1 where id=${id} and version=${Number(b.version)} returning id`.execute(
        db,
      )
    : await sql<{
        id: string;
      }>`insert into bookmarks(title,url,note,collection,icon,remind_at,position_index) values(${title},${url},${note},${folder},${siteIcon(b.icon, url)},${remind}::timestamptz,${pos}) returning id`.execute(
        db,
      );
  const key = result.rows[0]?.id || fail("书签已变动，请刷新后再编辑", 409);
  await sql`delete from bookmark_tags where bookmark=${key}`.execute(db);
  if (b.tags && !Array.isArray(b.tags)) fail("标签格式不正确");
  for (const tag of new Set((b.tags || []).map(str).filter(Boolean))) {
    if (/[,，]/.test(tag)) fail("请用逗号分隔不同标签");
    await sql`insert into tags(name) values(${tag}) on conflict do nothing`.execute(
      db,
    );
    await sql`insert into bookmark_tags select ${key},id from tags where lower(name)=lower(${tag}) on conflict do nothing`.execute(
      db,
    );
  }
  return { id: key };
}
export async function createApp(connectionString: string, secret: string) {
  if (!connectionString || !secret || secret.length < 32)
    throw Error("需要 DATABASE_URL 和至少 32 字符的 JWT_SECRET");
  const pool = new pg.Pool({ connectionString });
  const db = new Kysely<{}>({ dialect: new PostgresDialect({ pool }) });
  await migrate(pool);
  const app = Fastify({ bodyLimit: 32 * 1024 * 1024 });
  app.addHook("onClose", async () => db.destroy());
  await app.register(jwt, { secret, sign: { expiresIn: "15m" } });
  await app.register(rate, { global: false });
  app.setErrorHandler((e: any, req, res) => {
    if (e.code === "23503")
      return res.code(409).send({ message: "合集不存在或仍含子合集" });
    const code = e.statusCode || 500;
    if (code >= 500) console.error(req.id, e.code);
    res
      .code(code)
      .send({
        message: code >= 500 ? "服务暂时不可用" : e.message,
        ...(code < 500 && typeof e.code === "string" && !/^\d/.test(e.code)
          ? { code: e.code }
          : {}),
      });
  });
  app.addHook("onRequest", async (req, res) => {
    res
      .header("X-Content-Type-Options", "nosniff")
      .header("X-Frame-Options", "DENY")
      .header("Referrer-Policy", "no-referrer")
      .header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
      .header(
        "Content-Security-Policy",
        [
          "default-src 'none'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "connect-src 'self'",
          "font-src 'self'",
          "img-src 'self' https: data: blob:",
          "media-src blob:",
          "frame-src blob:",
          "object-src 'none'",
          "frame-ancestors 'none'",
          "base-uri 'none'",
          "form-action 'self'",
        ].join("; "),
      )
      .header("Cache-Control", "no-store");
    if (!req.routeOptions.url?.startsWith("/api/")) return;
    if (
      !["127.0.0.1", "localhost", process.env.PUBLIC_HOST]
        .filter(Boolean)
        .includes(req.hostname)
    )
      fail("Host 未授权", 403);
    if (
      req.method === "POST" &&
      req.headers["content-type"]?.split(";")[0] !== "application/json"
    )
      fail("仅支持 JSON", 415);
    if (
      ["/api/login", "/api/setup", "/api/status", "/api/refresh"].includes(
        req.url,
      )
    )
      return;
    const { sid } = await req.jwtVerify<{ sid: string }>();
    if (
      !(
        await sql`select id from sessions where id=${sid} and expires>now()`.execute(
          db,
        )
      ).rows.length
    )
      fail("请重新登录", 401);
  });
  app.get("/api/status", async () => ({
    initialized: !!(await sql`select id from owner_account`.execute(db)).rows
      .length,
    version: APP_VERSION,
  }));
  app.get("/api/account", async () => {
    const row = (
      await sql<{
        username: string;
        totp_enabled: boolean;
      }>`select username,totp_enabled from owner_account where id=1`.execute(db)
    ).rows[0];
    if (!row) fail("未初始化", 404);
    return {
      username: row.username,
      totpEnabled: !!row.totp_enabled,
      version: APP_VERSION,
    };
  });
  app.post("/api/account", async (req) => {
    const b = req.body as any;
    if (!b || typeof b !== "object") fail("无效数据");
    const row = (
      await sql<{
        username: string;
        password_hash: string;
      }>`select username,password_hash from owner_account where id=1`.execute(db)
    ).rows[0];
    if (!row) fail("未初始化", 404);
    const currentPassword =
      typeof b.currentPassword === "string" ? b.currentPassword : "";
    if (!(await verify(row.password_hash, currentPassword)))
      fail("当前密码不正确", 401);
    const nextUser =
      typeof b.username === "string" && b.username.trim()
        ? b.username.trim()
        : row.username;
    const nextPw = typeof b.newPassword === "string" ? b.newPassword : "";
    if (nextPw && nextPw.length < 10) fail("新密码至少 10 位");
    const nextHash = nextPw
      ? await hash(nextPw, { memoryCost: 19456, timeCost: 2, parallelism: 1 })
      : row.password_hash;
    await db.transaction().execute(async (trx) => {
      await sql`update owner_account set username=${nextUser},password_hash=${nextHash} where id=1`.execute(
        trx,
      );
      if (nextPw) {
        const currentSid = (req.user as { sid: string }).sid;
        await sql`delete from sessions where id <> ${currentSid}`.execute(trx);
      }
    });
    return { ok: true, username: nextUser };
  });
  app.post("/api/2fa/setup", async () => {
    const row = (
      await sql<{ username: string }>`select username from owner_account where id=1`.execute(
        db,
      )
    ).rows[0];
    if (!row) fail("未初始化", 404);
    const secret = generateTotpSecret();
    await sql`update owner_account set totp_secret=${secret},totp_enabled=false where id=1`.execute(
      db,
    );
    return { secret, otpauthUrl: otpauthUri(row.username, secret) };
  });
  app.post("/api/2fa/enable", async (req) => {
    const b = req.body as any;
    const code = typeof b?.code === "string" ? b.code : "";
    const row = (
      await sql<{ totp_secret: string | null }>`select totp_secret from owner_account where id=1`.execute(
        db,
      )
    ).rows[0];
    if (!row?.totp_secret) fail("请先生成 2FA 密钥");
    if (!verifyTotp(row.totp_secret, code))
      fail("验证码不正确，请检查设备时间后重试", 400);
    await sql`update owner_account set totp_enabled=true where id=1`.execute(db);
    return { enabled: true };
  });
  app.post("/api/2fa/disable", async (req) => {
    const b = req.body as any;
    const password = typeof b?.password === "string" ? b.password : "";
    const row = (
      await sql<{
        password_hash: string;
        totp_secret: string | null;
        totp_enabled: boolean;
      }>`select password_hash,totp_secret,totp_enabled from owner_account where id=1`.execute(
        db,
      )
    ).rows[0];
    if (!row) fail("未初始化", 404);
    if (!(await verify(row.password_hash, password)))
      fail("当前密码不正确", 401);
    if (b?.code && row.totp_enabled && !verifyTotp(row.totp_secret, String(b.code)))
      fail("两步验证码不正确", 401);
    await sql`update owner_account set totp_secret=null,totp_enabled=false where id=1`.execute(
      db,
    );
    return { enabled: false };
  });
  app.get("/health/live", async () => ({ ok: true }));
  app.get("/health/ready", async (_, res) => {
    try {
      await sql`select 1`.execute(db);
      return { ok: true };
    } catch {
      return res.code(503).send({ ok: false });
    }
  });
  app.get("/health", async () => {
    await sql`select 1`.execute(db);
    return { ok: true };
  });
  const authLimit = {
    config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
  };
  for (const route of ["setup", "login", "refresh"])
    app.post("/api/" + route, authLimit, async (req) => {
      const b = req.body as any;
      if (!b || typeof b !== "object") fail("无效数据");
      const refresh = randomBytes(32).toString("hex");
      let sid: string;
      if (route === "refresh") {
        const r = await sql<{
          id: string;
        }>`update sessions set digest=${digest(refresh)} where digest=${digest(required(b.refresh))} and expires>now() returning id`.execute(
          db,
        );
        sid = r.rows[0]?.id || fail("登录已过期", 401);
      } else {
        const user = required(b.username),
          pw = typeof b.password === "string" ? b.password : "";
        if (route === "setup") {
          if (pw.length < 10) fail("密码至少 10 位");
          if (
            !(
              await sql`insert into owner_account(id,username,password_hash) values(1,${user},${await hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 })}) on conflict do nothing returning id`.execute(
                db,
              )
            ).rows.length
          )
            fail("已初始化", 409);
        } else {
          const row = (
            await sql<{
              username: string;
              password_hash: string;
              totp_secret: string | null;
              totp_enabled: boolean;
            }>`select * from owner_account`.execute(db)
          ).rows[0];
          if (
            !row ||
            !(await verify(row.password_hash, pw)) ||
            row.username !== user
          )
            fail("用户名或密码错误", 401);
          if (row.totp_enabled) {
            const totp = typeof b.totp === "string" ? b.totp.trim() : "";
            if (!totp) fail("请输入 6 位两步验证码", 401, "TOTP_REQUIRED");
            if (!verifyTotp(row.totp_secret, totp))
              fail("两步验证码不正确", 401, "TOTP_INVALID");
          }
        }
        sid = (
          await sql<{
            id: string;
          }>`insert into sessions(digest,expires) values(${digest(refresh)},now()+interval '30 days') returning id`.execute(
            db,
          )
        ).rows[0].id;
      }
      return { access: app.jwt.sign({ sid }), refresh };
    });
  app.post("/api/logout", async (req) => {
    await sql`delete from sessions where id=${(req.user as any).sid}`.execute(
      db,
    );
    return { ok: true };
  });
  app.post("/api/lookup", async (req) => {
    const url = cleanUrl((req.body as { url?: unknown })?.url);
    const item = (await links(db, sql`b.url=${url} and b.trashed is null`))
      .rows[0];
    const highlights = item
      ? (
          await sql<{ id: string; annotations: unknown }>`select h.*, coalesce(json_agg(json_build_object('id',a.id,'body',a.body,'version',a.version,'created',a.created,'updated',a.updated) order by a.created,a.id) filter (where a.id is not null),'[]'::json) as annotations from highlights h left join annotations a on a.highlight=h.id where h.bookmark=${item.id} group by h.id order by h.start_offset,h.created,h.id`.execute(
            db,
          )
        ).rows
      : [];
    return {
      folders: (await folders(db)).rows,
      item,
      highlights,
    };
  });
  app.get("/api/library", async () =>
    db
      .transaction()
      .setIsolationLevel("repeatable read")
      .execute(async (tx) => ({
        folders: (await folders(tx)).rows,
        links: (await links(tx)).rows,
      })),
  );
  app.get("/api/highlights/:id", async (req) => {
    const bookmark = uuid((req.params as { id?: string }).id);
    const rows =
      await sql<{ id: string; annotations: unknown }>`select h.*, coalesce(json_agg(json_build_object('id',a.id,'body',a.body,'version',a.version,'created',a.created,'updated',a.updated) order by a.created,a.id) filter (where a.id is not null),'[]'::json) as annotations from highlights h left join annotations a on a.highlight=h.id where h.bookmark=${bookmark} group by h.id order by h.start_offset,h.created,h.id`.execute(
        db,
      );
    return { items: rows.rows };
  });
  app.get("/api/duplicates", async () => ({
    groups: duplicateGroups((await links(db)).rows),
  }));
  app.get("/api/export", async (_, res) =>
    db
      .transaction()
      .setIsolationLevel("repeatable read")
      .execute(async (tx) =>
        res
          .type("text/html; charset=utf-8")
          .header(
            "Content-Disposition",
            'attachment; filename="cloudbookmark.html"',
          )
          .send(exportHTML((await folders(tx)).rows, (await links(tx)).rows)),
      ),
  );
  app.post("/api/:action", async (req) =>
    db.transaction().execute(async (tx) => {
      const { action } = req.params as { action: string },
        b = req.body as any;
      if (!b || typeof b !== "object") fail("无效数据");
      await sql`select id from owner_account where id=1 for update`.execute(tx);
      const key = uuid(req.headers["idempotency-key"]),
        fp = digest(action + JSON.stringify(b));
      const prior = (
        await sql<{
          fingerprint: string;
          result: unknown;
        }>`select * from requests where key=${key}`.execute(tx)
      ).rows[0];
      if (prior) {
        if (prior.fingerprint !== fp) fail("请求标识冲突", 409);
        return prior.result;
      }
      let result: {
        id?: string;
        document?: string;
        count?: number;
        skipped?: number;
      } = {};
      const id = b.id ? uuid(b.id) : null;
      switch (action) {
        case "save-tabs": {
          if (!Array.isArray(b.tabs) || !b.tabs.length) fail("未选择网页");
          const collection = b.collection ? uuid(b.collection) : null;
          const existing = new Set(
            (
              await sql<{
                url: string;
              }>`select url from bookmarks where collection is not distinct from ${collection}::uuid and trashed is null`.execute(
                tx,
              )
            ).rows.map((x) => x.url),
          );
          const fresh: Partial<Link>[] = [];
          for (const tab of b.tabs) {
            const url = cleanUrl(tab?.url);
            if (existing.has(url)) continue;
            existing.add(url);
            fresh.push({ url, title: str(tab.title), collection });
          }
          for (const tab of fresh.reverse()) await put(tx, tab);
          result = {
            count: fresh.length,
            skipped: b.tabs.length - fresh.length,
          };
          break;
        }
        case "batch": {
          if (!Array.isArray(b.items) || !b.items.length) fail("请选择书签");
          const items = b.items.map((x: any) => ({
            id: uuid(x?.id),
            version: Number(x.version),
          }));
          const ids: string[] = items.map((x: any) => x.id);
          if (new Set(ids).size !== ids.length) fail("存在重复项");
          const check =
            await sql`select b.id from bookmarks b join jsonb_to_recordset(${JSON.stringify(items)}::jsonb) as i(id uuid,version int) on i.id=b.id and i.version=b.version where (b.trashed is not null)=${b.op === "restore"} for update of b`.execute(
              tx,
            );
          if (check.rows.length !== ids.length)
            fail("有书签已发生变化，整批未修改，请刷新后重试", 409);
          let change = sql`version=version+1`;
          if (b.op === "trash" || b.op === "restore")
            change = sql`${change},trashed=${b.op === "trash" ? new Date() : null}`;
          else if (b.op === "move")
            change = sql`${change},collection=${b.collection ? uuid(b.collection) : null}`;
          else if (b.op === "add-tags" || b.op === "remove-tags") {
            if (!Array.isArray(b.tags) || !b.tags.length) fail("请填写标签");
            for (const value of b.tags) {
              const name = required(value);
              if (/[,，]/.test(name)) fail("请用逗号分隔标签");
              if (b.op === "add-tags") {
                await sql`insert into tags(name) values(${name}) on conflict do nothing`.execute(
                  tx,
                );
                await sql`insert into bookmark_tags(bookmark,tag) select u.id,t.id from unnest(${ids}::uuid[]) u(id) cross join tags t where lower(t.name)=lower(${name}) on conflict do nothing`.execute(
                  tx,
                );
              } else
                await sql`delete from bookmark_tags using tags where tag=tags.id and lower(tags.name)=lower(${name}) and bookmark=any(${ids}::uuid[])`.execute(
                  tx,
                );
            }
          } else fail("未知批量操作");
          await sql`update bookmarks set ${change} where id=any(${ids}::uuid[])`.execute(
            tx,
          );
          result = { count: ids.length };
          break;
        }
        case "merge-duplicates": {
          const primary = uuid(b.id);
          if (!Array.isArray(b.sources) || !b.sources.length)
            fail("请选择要合并的重复书签");
          const inner: { id: string; version: number }[] = b.sources.map(
            (x: any) => ({
              id: uuid(x?.id),
              version: Number(x.version),
            }),
          );
          if (
            new Set(inner.map((x) => x.id)).size !== inner.length ||
            inner.some((x) => x.id === primary)
          )
            fail("存在重复项");
          const ids = [primary, ...inner.map((x) => x.id)];
          const lock = await sql<{
            id: string;
            url: string;
            note: string;
            version: number;
            trashed: string | null;
            favorite: boolean;
          }>`select id,url,note,version,trashed,coalesce(starred,raindrop->>'favorite'='true',false) as favorite from bookmarks where id=any(${ids}::uuid[]) for update`.execute(
            tx,
          );
          if (lock.rows.length !== ids.length)
            fail("有书签已发生变化，整批未修改，请刷新后重试", 409);
          const map = new Map(lock.rows.map((r) => [r.id, r]));
          if (
            lock.rows.some((r) => r.trashed) ||
            map.get(primary)!.version !== Number(b.version) ||
            inner.some((x) => map.get(x.id)!.version !== x.version)
          )
            fail("有书签已发生变化，整批未修改，请刷新后重试", 409);
          const keep = map.get(primary)!,
            keyed = canonicalUrl(keep.url);
          if (
            !keyed ||
            inner.some((x) => canonicalUrl(map.get(x.id)!.url) !== keyed)
          )
            fail("只能合并同一规范地址的重复书签");
          const related = await sql<{
            bookmark: string;
            name: string;
          }>`select bt.bookmark,t.name from bookmark_tags bt join tags t on t.id=bt.tag where bt.bookmark=any(${ids}::uuid[])`.execute(
            tx,
          );
          const mine = new Set(
            related.rows
              .filter((t) => t.bookmark === primary)
              .map((t) => t.name.toLowerCase()),
          );
          const extra = new Map<string, string>();
          for (const t of related.rows)
            if (!mine.has(t.name.toLowerCase()) && !extra.has(t.name.toLowerCase()))
              extra.set(t.name.toLowerCase(), t.name);
          let note = keep.note || "";
          for (const x of inner) {
            const text = (map.get(x.id)!.note || "").trim();
            if (text && !note.includes(text))
              note = note.trim() ? note.trimEnd() + "\n\n" + text : text;
          }
          if (note.length > 20000) note = note.slice(0, 20000);
          const favorite = lock.rows.some((r) => r.favorite);
          await sql`update bookmarks set note=${note},starred=${favorite},version=version+1 where id=${primary}`.execute(
            tx,
          );
          for (const name of extra.values()) {
            await sql`insert into tags(name) values(${name}) on conflict do nothing`.execute(
              tx,
            );
            await sql`insert into bookmark_tags(bookmark,tag) select ${primary},id from tags where lower(name)=lower(${name}) on conflict do nothing`.execute(
              tx,
            );
          }
          const moved = await sql<{
            id: string;
          }>`update bookmarks set trashed=now(),version=version+1 where id=any(${inner.map((x) => x.id)}::uuid[]) and trashed is null returning id`.execute(
            tx,
          );
          if (moved.rows.length !== inner.length)
            fail("有书签已发生变化，整批未修改，请刷新后重试", 409);
          result = { id: primary, count: inner.length };
          break;
        }
        case "arrange-bookmarks": {
          if (!Array.isArray(b.ids) || !b.ids.length) fail("未提供书签顺序");
          const ids = b.ids.map(uuid);
          await sql`update bookmarks b set position_index=v.pos from unnest(${ids}::uuid[]) with ordinality as v(id,pos) where b.id=v.id`.execute(
            tx,
          );
          result = { count: ids.length };
          break;
        }
        case "arrange": {
          const list = (await folders(tx)).rows;
          const source = list.find((f) => f.id === id);
          const target = list.find((f) => f.id === b.target);
          if (
            !source ||
            !target ||
            source === target ||
            !["before", "after", "inside"].includes(b.place)
          )
            fail("无效的移动位置");
          const parent = b.place === "inside" ? target.id : target.parent;
          for (
            let p = parent;
            p;
            p = list.find((f) => f.id === p)?.parent || null
          )
            if (p === source.id) fail("不能将合集移至自身或其子合集下", 409);
          const order = list
            .filter((f) => f.parent === parent && f.id !== source.id)
            .map((f) => f.id);
          const index =
            b.place === "inside"
              ? order.length
              : order.indexOf(target.id) + Number(b.place === "after");
          order.splice(index, 0, source.id);
          await sql`update collections c set position_index=v.pos,parent=${parent} from unnest(${order}::uuid[]) with ordinality as v(id,pos) where c.id=v.id`.execute(
            tx,
          );
          result = { id: source.id };
          break;
        }
        case "bookmarks":
          result = await put(tx, b, id || undefined);
          break;
        case "star": {
          if (typeof b.favorite !== "boolean") fail("星标状态无效");
          const r =
            await sql`update bookmarks set starred=${b.favorite},version=version+1 where id=${uuid(id)} and version=${Number(b.version)} and trashed is null returning id`.execute(
              tx,
            );
          if (!r.rows.length) fail("书签已发生变化，请刷新", 409);
          result = { id: id! };
          break;
        }
        case "remind": {
          if (!id) fail("无效的编号");
          if (!Object.prototype.hasOwnProperty.call(b, "at"))
            fail("提醒时间无效");
          const at = parseRemind(b.at);
          const r =
            await sql`update bookmarks set remind_at=${at}::timestamptz,version=version+1 where id=${id} and version=${Number(b.version)} and trashed is null returning id`.execute(
              tx,
            );
          if (!r.rows.length) fail("书签已发生变化，请刷新", 409);
          result = { id };
          break;
        }
        case "highlight": {
          if (id) {
            const a = highlightAnchor(b),
              c = highlightColor(b.color);
            const r =
              await sql`update highlights set exact=${a.exact},prefix=${a.prefix},suffix=${a.suffix},start_offset=${a.start},end_offset=${a.end},color=${c},updated=now() where id=${id} returning id`.execute(
                tx,
              );
            if (!r.rows.length) fail("高亮不存在", 404);
            result = { id };
          } else {
            const bookmark = uuid(b.bookmark),
              a = highlightAnchor(b),
              c = highlightColor(b.color);
            const doc = b.document
              ? (
                  await sql<{
                    id: string;
                    url: string | null;
                  }>`select id,url from documents where id=${uuid(b.document)} and bookmark=${bookmark}`.execute(
                    tx,
                  )
                ).rows[0]
              : (
                  await sql<{
                    id: string;
                    url: string | null;
                  }>`select id,url from documents where bookmark=${bookmark} and url=(select url from bookmarks where id=${bookmark}) limit 1`.execute(
                    tx,
                  )
                ).rows[0] ||
                (
                  await sql<{
                    id: string;
                    url: string | null;
                  }>`select id,url from documents where bookmark=${bookmark} order by changed desc limit 1`.execute(
                    tx,
                  )
                ).rows[0];
            if (!doc) fail("归档文档不存在");
            const row = (
              await sql<{
                id: string;
              }>`insert into highlights(bookmark,document,url,exact,prefix,suffix,start_offset,end_offset,color) values(${bookmark},${doc.id},${doc.url || ""},${a.exact},${a.prefix},${a.suffix},${a.start},${a.end},${c}) returning id`.execute(
                tx,
              )
            ).rows[0];
            result = { id: row.id, document: doc.id };
          }
          break;
        }
        case "annotations": {
          const bodyText = str(b.body);
          if (!bodyText) fail("请填写批注内容");
          if (bodyText.length > 4000) fail("批注内容过长");
          if (id) {
            const r =
              await sql`update annotations set body=${bodyText},version=version+1,updated=now() where id=${id} and version=${Number(b.version)} returning id`.execute(
                tx,
              );
            if (!r.rows.length) fail("批注已发生变化，请刷新", 409);
            result = { id };
          } else {
            const highlight = uuid(b.highlight);
            if (
              !(
                await sql`select id from highlights where id=${highlight}`.execute(
                  tx,
                )
              ).rows.length
            )
              fail("高亮不存在");
            const row = (
              await sql<{
                id: string;
              }>`insert into annotations(highlight,body) values(${highlight},${bodyText}) returning id`.execute(
                tx,
              )
            ).rows[0];
            result = { id: row.id };
          }
          break;
        }
        case "remove-highlight": {
          const r =
            await sql`delete from highlights where id=${uuid(id)} returning id`.execute(
              tx,
            );
          if (!r.rows.length) fail("高亮不存在", 404);
          result = { id: id! };
          break;
        }
        case "remove-annotation": {
          const r =
            await sql`delete from annotations where id=${uuid(id)} and version=${Number(b.version)} returning id`.execute(
              tx,
            );
          if (!r.rows.length) fail("批注已发生变化，请刷新", 409);
          result = { id: id! };
          break;
        }
        case "trash":
        case "restore": {
          const updated =
            await sql`update bookmarks set trashed=${action === "trash" ? new Date() : null},version=version+1 where id=${uuid(id)} and version=${Number(b.version)} returning id`.execute(
              tx,
            );
          if (!updated.rows.length) fail("书签已发生变化，请刷新", 409);
          result = { id: id! };
          break;
        }
        case "collections": {
          const parent = b.parent ? uuid(b.parent) : null,
            title = required(b.title);
          if (id) {
            const cycle =
              await sql`with recursive children as (select id from collections where id=${id} union all select c.id from collections c join children on c.parent=children.id) select id from children where id=${parent}`.execute(
                tx,
              );
            if (cycle.rows.length) fail("不能将合集移至自身或其子合集下", 409);
            if (
              !(
                await sql`update collections set title=${title},position_index=case when parent is distinct from ${parent}::uuid then null else position_index end,parent=${parent} where id=${id} returning id`.execute(
                  tx,
                )
              ).rows.length
            )
              fail("合集不存在", 404);
            result = { id };
          } else
            result = (
              await sql<{
                id: string;
              }>`insert into collections(title,parent) values(${title},${parent}) returning id`.execute(
                tx,
              )
            ).rows[0];
          break;
        }
        case "remove-folder":
          await sql`update bookmarks set collection=null,version=version+1 where collection=${uuid(id)}`.execute(
            tx,
          );
          if (
            !(
              await sql`delete from collections where id=${id} returning id`.execute(
                tx,
              )
            ).rows.length
          )
            fail("合集不存在", 404);
          result = { id: id! };
          break;
        case "import": {
          const data = parseHTML(required(b.html));
          let skipped = 0;
          for (const f of data.folders)
            await sql`insert into collections(id,title,parent) values(${f.id},${f.title},${f.parent})`.execute(
              tx,
            );
          for (const l of data.links) {
            try {
              cleanUrl(l.url);
            } catch {
              skipped++;
              continue;
            }
            await put(tx, l);
          }
          result = { count: data.links.length - skipped, skipped };
          break;
        }
        default:
          fail("未知操作", 404);
      }
      const state = await sql<{
        revision: string;
      }>`update owner_account set revision=revision+1,dirty_since=coalesce(dirty_since,now()),backup_due=least(now()+${Number(process.env.BACKUP_DEBOUNCE_MS || 2000)}*interval '1 millisecond',coalesce(dirty_since,now())+interval '30 seconds') returning revision`.execute(
        tx,
      );
      await sql`insert into changes(revision,action,entity) values(${state.rows[0].revision},${action},${result.id || null})`.execute(
        tx,
      );
      await sql`insert into requests values(${key},${fp},${JSON.stringify(result)})`.execute(
        tx,
      );
      return result;
    }),
  );
  if (process.env.BACKUP_DIR) features(app, pool, process.env.BACKUP_DIR);
  const root = resolve("apps/web/dist");
  if (existsSync(root)) await app.register(serve, { root });
  return app;
}
