import pg from "pg";
import type { Link } from "../../packages/domain/html.ts";
import { canonicalUrl } from "../../packages/domain/url.ts";
import { retryCandidate } from "./archive.ts";
export type DupGroup = { key: string; items: Link[] };
// Active bookmarks grouped by canonical URL; only groups with two or more items.
export function duplicateGroups(list: Link[]): DupGroup[] {
  const map = new Map<string, Link[]>();
  for (const b of list) {
    if (b.trashed) continue;
    const key = canonicalUrl(b.url);
    if (!key) continue;
    const items = map.get(key) || [];
    items.push(b);
    map.set(key, items);
  }
  return [...map.entries()]
    .filter(([, items]) => items.length > 1)
    .map(([key, items]) => ({
      key,
      items: items.sort((a, b) =>
        a.created < b.created
          ? -1
          : a.created > b.created
            ? 1
            : a.id < b.id
              ? -1
              : 1,
      ),
    }))
    .sort(
      (a, b) =>
        b.items.length - a.items.length || (a.key < b.key ? -1 : 1),
    );
}
export type CheckState = "ok" | "broken" | "limited" | "blocked";
export type CheckKind =
  | "ok"
  | "notfound"
  | "gone"
  | "server"
  | "timeout"
  | "network"
  | "auth"
  | "ratelimit"
  | "other"
  | "blocked";
// Results that never suggest removal: permission limits and rate limits are
// "limited"; blocked addresses are skipped and do not count as failures.
export function classify(
  status?: number,
  error?: unknown,
): { kind: CheckKind; state: CheckState } {
  if (error) {
    const text = String((error as any)?.message ?? error);
    if (
      ["已阻止非公网地址", "代理返回 Fake-IP", "不支持的地址或重定向"].includes(
        text,
      )
    )
      return { kind: "blocked", state: "blocked" };
    if (
      /timeout|aborted|ETIMEDOUT/i.test(text) ||
      ["TimeoutError", "AbortError"].includes((error as any)?.name)
    )
      return { kind: "timeout", state: "broken" };
    return { kind: "network", state: "broken" };
  }
  const s = Number(status);
  if (s >= 200 && s < 400) return { kind: "ok", state: "ok" };
  if (s === 404) return { kind: "notfound", state: "broken" };
  if (s === 410) return { kind: "gone", state: "broken" };
  if (s >= 500) return { kind: "server", state: "broken" };
  if (s === 401 || s === 403) return { kind: "auth", state: "limited" };
  if (s === 429) return { kind: "ratelimit", state: "limited" };
  return { kind: "other", state: "limited" };
}
export type Probe = (url: string) => Promise<number>;
export type CheckProgress = {
  total: number;
  done: number;
  ok: number;
  broken: number;
  limited: number;
  blocked: number;
};
// Only the same conservative candidates as the DNS retry batch:
// HTTP(S), eligible public domain names, standard ports, no credential URLs
// and no logout/token style action links.
export async function checkCandidates(pool: pg.Pool) {
  const rows = await pool.query(
    "select id,url from bookmarks where trashed is null order by created,id",
  );
  return rows.rows
    .filter((r) => retryCandidate(r.url))
    .map((r) => String(r.id));
}
export async function checkBatch(
  pool: pg.Pool,
  ids: string[],
  probe: Probe,
  progress: (s: CheckProgress) => void,
  concurrency = 2,
) {
  const queue = [...ids];
  const count: CheckProgress = {
    total: ids.length,
    done: 0,
    ok: 0,
    broken: 0,
    limited: 0,
    blocked: 0,
  };
  progress({ ...count });
  async function worker() {
    while (queue.length) {
      const id = queue.shift()!;
      const row = (
        await pool.query(
          "select id,url from bookmarks where id=$1 and trashed is null",
          [id],
        )
      ).rows[0];
      if (!row) {
        count.done++;
        progress({ ...count });
        continue;
      }
      let status: number | undefined,
        error: unknown;
      try {
        status = await probe(row.url);
      } catch (e) {
        error = e;
      }
      const { kind, state } = classify(status, error);
      const streak = state === "broken" ? 1 : 0;
      await pool.query(
        "insert into link_checks(bookmark,url,state,kind,status,error,streak) values($1,$2,$3,$4,$5,$6,$7) on conflict(bookmark) do update set url=excluded.url,state=excluded.state,kind=excluded.kind,status=excluded.status,error=excluded.error,streak=case when excluded.state='broken' then link_checks.streak+1 else 0 end,checked_at=now()",
        [
          row.id,
          row.url,
          state,
          kind,
          status ?? null,
          error
            ? String((error as any)?.message ?? error).slice(0, 200)
            : null,
          streak,
        ],
      );
      count[state]++;
      count.done++;
      progress({ ...count });
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return count;
}
