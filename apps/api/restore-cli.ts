import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { hash } from "@node-rs/argon2";
import type pg from "pg";
import { Backup } from "./backup.ts";
import { migrate } from "./schema.ts";
export type RestoreOptions = {
  id?: string;
  apply?: boolean;
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
};
// Preflight + apply shared by scripts/restore.ts and the recovery drill.
// Without --apply it only verifies the selected generation and prints a summary.
// Current generation corruption never falls back silently: complete older
// generations are listed with their estimated loss and must be chosen explicitly.
export async function restoreFromBackup(
  pool: pg.Pool,
  root: string,
  options: RestoreOptions = {},
) {
  const env = options.env || process.env;
  const log = options.log || ((line: string) => console.log(line));
  await migrate(pool);
  const backup = new Backup(pool, root);
  const ids = await backup.list();
  if (!ids.length) throw Error("没有可用备份版本");
  let id = options.id;
  if (!id) {
    let current = "";
    try {
      current = (await readFile(join(root, "CURRENT"), "utf8")).trim();
    } catch {}
    if (!current)
      throw Error(
        "缺少 CURRENT 指针，无法确定当前版本；可用版本：" +
          ids.slice(0, 5).join(", ") +
          "。请显式指定版本。",
      );
    id = current;
  }
  let data: any;
  try {
    data = await backup.check(id);
  } catch (e: any) {
    if (options.id) throw e;
    const valid: { id: string; revision: string; time: string; bookmarks: number }[] =
      [];
    for (const other of ids) {
      if (other === id) continue;
      try {
        const d = await backup.check(other);
        valid.push({
          id: other,
          revision: d.revision,
          time: new Date(Number(other.slice(0, 13))).toISOString(),
          bookmarks: d.bookmarks.length,
        });
      } catch {}
    }
    let currentRevision: number | undefined;
    try {
      const m = JSON.parse(
        await readFile(join(backup.versions, id, "manifest.json"), "utf8"),
      );
      if (Number.isFinite(Number(m.revision)))
        currentRevision = Number(m.revision);
    } catch {}
    const lines = valid.slice(0, 5).map(
      (v) =>
        `${v.id}（时间 ${v.time}，修订 ${v.revision}，${v.bookmarks} 条书签` +
        (currentRevision !== undefined
          ? `，落后约 ${Math.max(0, currentRevision - Number(v.revision))} 个变更`
          : "，预计损失无法计算") +
        "）",
    );
    throw Error(
      `当前版本 ${id} 校验失败：${e.message}。最近的完整版本：${
        lines.length ? lines.join("；") : "无"
      }。未自动回退，请显式指定版本后重试。`,
    );
  }
  const initialized = !!(await pool.query("select 1 from owner_account")).rowCount;
  const summary = {
    mode: initialized ? "replace" : "fresh",
    id,
    revision: Number(data.revision),
    bookmarks: data.bookmarks.length,
    collections: data.collections.length,
    documents: data.documents.length,
    highlights: Array.isArray(data.highlights) ? data.highlights.length : 0,
    annotations: Array.isArray(data.annotations) ? data.annotations.length : 0,
  };
  if (!options.apply) {
    log(JSON.stringify({ ...summary, applied: false }));
    return { ...summary, applied: false as const };
  }
  if (!initialized) {
    const username = String(env.RESTORE_ADMIN_USER || "").trim();
    const password = String(env.RESTORE_ADMIN_PASSWORD || "");
    if (!username)
      throw Error("空库恢复需要设置 RESTORE_ADMIN_USER 和 RESTORE_ADMIN_PASSWORD（至少 10 位）");
    if (password.length < 10) throw Error("RESTORE_ADMIN_PASSWORD 至少 10 位");
    const passwordHash = await hash(password, {
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    const result = await backup.restoreFresh(id, { username, passwordHash });
    const published = await backup.publish(true);
    const output = { ...summary, applied: true as const, fresh: true, ...result, published };
    log(JSON.stringify(output));
    return output;
  }
  const revision = (await pool.query("select revision from owner_account")).rows[0]
    .revision;
  const result = await backup.restore(id, revision);
  const published = await backup.publish(true);
  const output = {
    ...summary,
    applied: true as const,
    fresh: false,
    safety: result.safety,
    published,
  };
  log(JSON.stringify(output));
  return output;
}
