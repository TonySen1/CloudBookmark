import type { FastifyInstance } from "fastify";
import { verify } from "@node-rs/argon2";
import pg from "pg";
import { Backup } from "./backup.ts";
import { startWorker } from "./worker.ts";
import {
  transaction,
  changed,
  sha,
  candidates,
  retryBatch,
  probeUrl,
  type Batch,
} from "./archive.ts";
import {
  checkBatch,
  checkCandidates,
  type CheckProgress,
} from "./maintenance.ts";
const fail = (message: string): never => {
  throw Object.assign(Error(message), { statusCode: 400 });
};
function fileType(b: Buffer) {
  if (b.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
    return "image/png";
  if (b.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (b.subarray(0, 3).toString() === "GIF") return "image/gif";
  if (
    b.subarray(4, 8).toString() === "ftyp" &&
    /^([im]so|mp4|avc|M4V)/.test(b.subarray(8, 12).toString())
  )
    return "video/mp4";
  if (b.subarray(0, 3).toString() === "ID3") return "audio/mpeg";
  fail("目前支持 PDF、PNG、JPEG、GIF、MP4 和带 ID3 的 MP3");
}
export function features(app: FastifyInstance, pool: pg.Pool, root: string) {
  const backup = new Backup(pool, root);
  let running: Promise<unknown> | undefined;
  let status: Batch | undefined,
    checking: Promise<unknown> | undefined,
    checkStatus: CheckProgress | undefined;
  // Compose runs the standalone Worker and sets WORKER_ENABLED=false so the API
  // does not duplicate background work; dev/tests keep the in-process fallback.
  const worker =
    process.env.WORKER_ENABLED === "false"
      ? undefined
      : startWorker(pool, root);
  app.get("/api/archive/status", async () => ({
    enabled:
      process.env.ARCHIVE_ENABLED !== "false" && !process.env.ARCHIVE_DOH,
    eligible: (await candidates(pool)).length,
    running: !!running,
    status,
  }));
  app.post("/api/archive/retry-fake-ip", async (req) => {
    if ((req.body as any)?.confirm !== "single-batch-google-dns")
      return fail("请先确认仅本次使用加密 DNS");
    if (process.env.ARCHIVE_ENABLED === "false" || process.env.ARCHIVE_DOH)
      return fail("当前配置无法批量重试");
    const ids = await candidates(pool);
    if (running) return fail("已有重试任务正在运行");
    if (!ids.length) return fail("没有可重试的记录");
    running = retryBatch(pool, ids, (s) => {
      status = s;
    })
      .catch(() => console.error("batch retry failed"))
      .finally(() => {
        running = undefined;
      });
    return { total: ids.length };
  });
  app.get("/api/link-checks", async () => ({
    running: !!checking,
    status: checkStatus,
    items: (
      await pool.query(
        "select lc.bookmark,lc.url,lc.state,lc.kind,lc.status,lc.error,lc.streak,lc.checked_at,(lc.state='broken' and lc.streak>=2) as suggested,b.title,b.version,b.collection from link_checks lc join bookmarks b on b.id=lc.bookmark where b.trashed is null order by (lc.state<>'ok') desc, (lc.state='broken' and lc.streak>=2) desc, lc.checked_at desc",
      )
    ).rows,
  }));
  app.post("/api/check-links", async (req) => {
    if (checking) return fail("已有死链检查任务正在运行");
    const body = (req.body as any) || {};
    const ids: string[] = Array.isArray(body.ids)
      ? body.ids.filter((x: unknown) => typeof x === "string")
      : await checkCandidates(pool);
    if (!ids.length) return fail("没有可检查的网址");
    if (ids.length > 5000) return fail("一次最多检查 5000 条");
    checking = checkBatch(pool, ids, (u) => probeUrl(u), (s) => {
      checkStatus = s;
    })
      .catch(() => console.error("link check failed"))
      .finally(() => {
        checking = undefined;
      });
    return { total: ids.length };
  });
  app.addHook("onClose", async () => {
    await Promise.all([running, checking]);
    await worker?.close();
  });
  app.get("/api/backups", async () => ({
    ...(
      await pool.query(
        "select revision,backed_up,backup_time,backup_error,dirty_since from owner_account",
      )
    ).rows[0],
    versions: await backup.list(),
  }));
  app.post("/api/backups/run", async () => ({
    id: await backup.publish(true),
  }));
  app.post(
    "/api/backups/restore",
    { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } },
    async (req) => {
      const { id, revision, password } = req.body as any;
      const hash = (await pool.query("select password_hash from owner_account"))
        .rows[0].password_hash;
      if (!password || !(await verify(hash, password))) return fail("密码错误");
      try {
        return await backup.restore(id, revision);
      } catch (e: any) {
        return fail(e.message);
      }
    },
  );
  app.post("/api/search", async (req) => {
    const words = String((req.body as any).q || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return [];
    const result = await pool.query(
      `select b.id from bookmarks b where not exists (
 select from unnest($1::text[]) word where
 strpos(lower(b.title||' '||b.note||' '||b.url||' '||coalesce(b.raindrop->>'excerpt','')),lower(word))=0
 and not exists(select 1 from tags t join bookmark_tags bt on t.id=bt.tag where bt.bookmark=b.id and strpos(lower(t.name),lower(word))>0)
 and not exists(select 1 from annotations a join highlights h on h.id=a.highlight where h.bookmark=b.id and strpos(lower(a.body),lower(word))>0)
and not exists(select 1 from documents d where d.bookmark=b.id and
 (lower(d.body) like '%'||lower(replace(replace(replace(word,'!','!!'),'%','!%'),'_','!_'))||'%' escape '!' or strpos(lower(d.title||' '||d.summary),lower(word))>0)))`,
      [words],
    );
    return result.rows.map((r) => r.id);
  });
  app.get(
    "/api/docs/:id",
    async (req) =>
      (
        await pool.query(
          "select id,title,summary,url,body,mime,state,error,changed,digest from documents where bookmark=$1 order by changed desc",
          [(req.params as any).id],
        )
      ).rows,
  );
  app.post("/api/retry", async (req) =>
    transaction(pool, async (c) => {
      const r = await c.query(
        "update documents set state='queued',changed=now(),error=null,doh_once=$2 where id=$1 and state='failed' returning id",
        [(req.body as any).id, (req.body as any).doh === true],
      );
      if (!r.rowCount) fail("当前无法重试");
      await changed(c, "retry");
      return { ok: true };
    }),
  );
  app.post("/api/upload", async (req) => {
    const { id, name, data } = req.body as any;
    const bytes = Buffer.from(data, "base64"),
      mime = fileType(bytes),
      digest = sha(bytes);
    if (!name || /[\\/]/.test(name)) fail("无效文件名");
    return transaction(pool, async (c) => {
      await c.query("insert into blobs values($1,$2) on conflict do nothing", [
        digest,
        bytes,
      ]);
      await c.query(
        "insert into documents(bookmark,title,mime,digest,state) values($1,$2,$3,$4,$5)",
        [
          id,
          name,
          mime,
          digest,
          mime === "application/pdf" ? "queued" : "ready",
        ],
      );
      await changed(c, "upload");
      return { ok: true };
    });
  });
  app.get("/api/file/:id", async (req, res) => {
    const row = (
      await pool.query(
        "select mime,data from documents join blobs using(digest) where id=$1",
        [(req.params as any).id],
      )
    ).rows[0];
    if (!row || fileType(row.data) !== row.mime) return fail("文件不可用");
    return res.type(row.mime).send(row.data);
  });
}
