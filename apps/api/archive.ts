import pg from "pg";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
export const sha = (s: Buffer | string) =>
  createHash("sha256").update(s).digest("hex");
export function publicAddress(ip: string) {
  const addr = ipaddr.parse(ip);
  return (
    addr.range() === "unicast" &&
    (addr.kind() === "ipv4" ||
      (addr as ipaddr.IPv6).match(ipaddr.parse("2000::") as ipaddr.IPv6, 3))
  );
}
export function fakeIP(address: string) {
  return ipaddr.IPv4.isValid(address) && /^198\.(18|19)\./.test(address);
}
export function eligibleDomain(host: string) {
  return (
    !ipaddr.isValid(host) &&
    host.includes(".") &&
    !/(^|\.)(localhost|local|lan|internal|home|arpa|localdomain|invalid|corp|onion|test|example|intranet|private|localnet|ts\.net)$/i.test(
      host.replace(/\.$/, ""),
    ) &&
    /^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(host)
  );
}
export function retryCandidate(raw: string) {
  try {
    const u = new URL(raw);
    return (
      ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      !u.port &&
      eligibleDomain(u.hostname) &&
      !/(?:^|[/?&])(logout|signout|delete|unsubscribe|access_token|token|password|secret|api_key|auth|signature)(?:[/?&=]|$)/i.test(
        u.pathname + u.search,
      )
    );
  } catch {
    return false;
  }
}
async function resolvePublic(host: string, once: boolean) {
  if (ipaddr.isValid(host)) return lookup(host, { all: true });
  if (!eligibleDomain(host)) throw Error("已阻止非公网地址");
  let endpoint = process.env.ARCHIVE_DOH;
  if (!endpoint) {
    const local = await lookup(host, { all: true });
    if (!once || !local.length || !local.every((h) => fakeIP(h.address)))
      return local;
    endpoint = "https://dns.google/resolve";
  }
  const results = await Promise.all(
    [1, 28].map(async (type) => {
      const u = new URL(endpoint);
      if (u.protocol !== "https:") throw Error("DoH 必须使用 HTTPS");
      u.searchParams.set("name", host);
      u.searchParams.set("type", type === 1 ? "A" : "AAAA");
      const r = await fetch(u, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: { accept: "application/dns-json" },
      });
      if (!r.ok) throw Error("DoH 解析失败");
      const payload = (await r.json()) as {
        Status: number;
        Answer?: { data: string; type: number }[];
      };
      if (payload.Status !== 0) throw Error("域名解析失败");
      return (payload.Answer || [])
        .filter((x) => x.type === type)
        .map((x) => ({ address: x.data, family: type === 1 ? 4 : 6 }));
    }),
  );
  return results.flat();
}
async function download(url: URL, once: boolean, hops = 0): Promise<Buffer> {
  if (
    hops > 4 ||
    !["http:", "https:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password
  )
    throw Error("不支持的地址或重定向");
  const hosts = await resolvePublic(url.hostname.replace(/^\[|\]$/g, ""), once);
  if (hosts.length && hosts.every((x) => fakeIP(x.address)))
    throw Error("代理返回 Fake-IP");
  if (!hosts.length || hosts.some((x) => !publicAddress(x.address)))
    throw Error("已阻止非公网地址");
  const host = hosts[0];
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      const req = (url.protocol === "https:" ? https : http).get(
        url,
        {
          agent: false,
          family: host.family,
          lookup: (_h, _opts, done) =>
            queueMicrotask(() => done(null, host.address, host.family)),
          headers: {
            "User-Agent": "CloudBookmark/0.2",
            "Accept-Encoding": "identity",
          },
          signal: AbortSignal.timeout(12000),
        },
        resolve,
      );
      req.on("socket", (socket) => socket.once("error", reject));
      req.on("error", reject);
    },
  );
  const status = response.statusCode || 0;
  if (status >= 300 && status < 400 && response.headers.location) {
    response.destroy();
    return download(new URL(response.headers.location, url), once, hops + 1);
  }
  if (status !== 200) {
    response.destroy();
    throw Error("HTTP " + status);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) throw Error("网页超过 16 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
// Manual dead-link probe: same address rules as download(), HEAD only, no body.
export async function probeUrl(
  raw: string,
  once = false,
  hops = 0,
): Promise<number> {
  const url = new URL(raw);
  if (
    hops > 4 ||
    !["http:", "https:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password
  )
    throw Error("不支持的地址或重定向");
  const hosts = await resolvePublic(
    url.hostname.replace(/^\[|\]$/g, ""),
    once,
  );
  if (hosts.length && hosts.every((x) => fakeIP(x.address)))
    throw Error("代理返回 Fake-IP");
  if (!hosts.length || hosts.some((x) => !publicAddress(x.address)))
    throw Error("已阻止非公网地址");
  const host = hosts[0];
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      const req = (url.protocol === "https:" ? https : http).request(
        url,
        {
          method: "HEAD",
          agent: false,
          family: host.family,
          lookup: (_h, _opts, done) =>
            queueMicrotask(() => done(null, host.address, host.family)),
          headers: { "User-Agent": "CloudBookmark/0.4", Accept: "*/*" },
          signal: AbortSignal.timeout(10000),
        },
        resolve,
      );
      req.on("socket", (socket) => socket.once("error", reject));
      req.on("error", reject);
      req.end();
    },
  );
  const status = response.statusCode || 0;
  if (status >= 300 && status < 400 && response.headers.location) {
    response.destroy();
    return probeUrl(new URL(response.headers.location, url).href, once, hops + 1);
  }
  response.destroy();
  return status;
}
export function extract(html: string, source: string) {
  const { document } = parseHTML(html);
  const meta = (name: string) =>
    document
      .querySelector('meta[property="' + name + '"],meta[name="' + name + '"]')
      ?.getAttribute("content") || "";
  const title = meta("og:title") || document.title,
    summary = meta("description") || meta("og:description");
  let cover = "";
  try {
    const raw = meta("og:image");
    if (raw) {
      const u = new URL(raw, source);
      if (["https:", "http:"].includes(u.protocol)) cover = u.href;
    }
  } catch {}
  document
    .querySelectorAll("script,style,noscript,iframe,form,object,svg,template")
    .forEach((n) => n.remove());
  const fallback = document.body?.textContent;
  const result = new Readability(
    document.cloneNode(true) as unknown as Document,
    { maxElemsToParse: 40000 },
  ).parse();
  const body = (result?.textContent || fallback || "")
    .trim()
    .replaceAll("\0", "");
  if (!body) throw Error("页面没有可读正文");
  return {
    body,
    title: title || result?.title || "",
    summary: summary || body.slice(0, 180),
    cover,
  };
}
export async function pdfText(data: Buffer) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(data),
    useSystemFonts: false,
    disableFontFace: true,
  });
  try {
    const doc = await task.promise;
    const parts = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      parts.push(
        (await page.getTextContent()).items
          .map((it) => ("str" in it ? it.str : ""))
          .join(" "),
      );
      page.cleanup();
    }
    return parts.join("\n").replaceAll("\0", "");
  } finally {
    await task.destroy();
  }
}
export async function changed(c: pg.PoolClient, action: string) {
  await c.query(
    "with delta as (update owner_account set revision=revision+1,dirty_since=coalesce(dirty_since,now()),backup_due=least(now()+$1*interval '1 millisecond',coalesce(dirty_since,now())+interval '30 seconds') returning revision) insert into changes(revision,action) select revision,$2 from delta",
    [Number(process.env.BACKUP_DEBOUNCE_MS || 2000), action],
  );
}
export async function transaction<T>(
  pool: pg.Pool,
  fn: (c: pg.PoolClient) => Promise<T>,
) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("select id from owner_account for update");
    const v = await fn(c);
    await c.query("COMMIT");
    return v;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function archiveNext(pool: pg.Pool, retryId?: string) {
  const d = (
    await pool.query(
      retryId
        ? "select d.* from documents d join bookmarks b on d.bookmark=b.id and d.url=b.url where d.id=$1 and d.state='failed' and b.trashed is null and d.error in ('已阻止非公网地址','代理返回 Fake-IP')"
        : "select d.* from documents d join bookmarks b on d.bookmark=b.id where d.state='queued' and b.trashed is null and (d.url=b.url or d.url is null) order by d.changed limit 1",
      retryId ? [retryId] : [],
    )
  ).rows[0];
  if (!d) return;
  if (retryId) {
    if (!retryCandidate(d.url)) return;
    const ips = await lookup(new URL(d.url).hostname, { all: true }).catch(
      () => [],
    );
    if (!ips.length || !ips.every((i) => fakeIP(i.address))) return;
  }
  let data: Buffer | undefined,
    body = "",
    title = d.title,
    summary = "",
    cover = "",
    mime = d.mime,
    error = "";
  try {
    if (d.url) data = await download(new URL(d.url), !!retryId || d.doh_once);
    else
      data = (
        await pool.query("select data from blobs where digest=$1", [d.digest])
      ).rows[0].data;
    if (!data) throw Error("文件不存在");
    if (data.subarray(0, 5).toString() === "%PDF-") {
      mime = "application/pdf";
      body = await pdfText(data);
    } else if (d.url) {
      const html = data.toString("utf8");
      if (!/<(html|body|article|head|p)[ >]/i.test(html))
        throw Error("非 HTML 或 PDF 内容");
      ({ title, summary, body, cover } = extract(html, d.url));
      data = undefined;
    } else throw Error("无效 PDF");
  } catch (e: any) {
    error = String(e.message).slice(0, 200);
  }
  return transaction(pool, async (c) => {
    const id = (
      await c.query(
        "select d.id from documents d join bookmarks b on b.id=d.bookmark where d.id=$1 and d.state=$3 and date_trunc('millisecond',d.changed)=$2 and b.trashed is null and (d.url is null or d.url=b.url)",
        [d.id, d.changed, d.state],
      )
    ).rowCount;
    if (!id) return;
    if (error)
      await c.query(
        "update documents set state='failed',changed=clock_timestamp(),doh_once=false,error=$2 where id=$1",
        [d.id, error],
      );
    else {
      if (data)
        await c.query(
          "insert into blobs values($1,$2) on conflict do nothing",
          [sha(data), data],
        );
      await c.query(
        "update documents set state='ready',doh_once=false,error=null,body=$2,title=$3,summary=$4,cover=$5,mime=$6,digest=$7,changed=now() where id=$1",
        [d.id, body, title, summary, cover, mime, data ? sha(data) : null],
      );
    }
    await changed(c, "archive");
    return error ? "failed" : "ready";
  });
}

export async function candidates(pool: pg.Pool) {
  const rows = await pool.query(
    "select d.id,d.url from documents d join bookmarks b on b.id=d.bookmark and b.url=d.url where b.trashed is null and d.state='failed' and d.error in ('已阻止非公网地址','代理返回 Fake-IP') order by d.id",
  );
  return rows.rows
    .filter((x) => retryCandidate(x.url))
    .map((x) => String(x.id));
}
export async function retryBatch(
  pool: pg.Pool,
  ids: string[],
  progress: (s: Batch) => void,
) {
  const queue = [...ids];
  const count = { total: ids.length, ready: 0, failed: 0, skipped: 0 };
  progress({ ...count });
  async function worker() {
    while (queue.length) {
      const id = queue.shift()!;
      const status = await archiveNext(pool, id).catch(() => "failed" as const);
      count[status || "skipped"]++;
      progress({ ...count });
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return count;
}
export type Batch = {
  total: number;
  ready: number;
  failed: number;
  skipped: number;
};
