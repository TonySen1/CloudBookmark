import pg from "pg";
import { restoreFromBackup } from "../apps/api/restore-cli.ts";
if (!process.env.DATABASE_URL || !process.env.BACKUP_DIR)
  throw Error("需要 DATABASE_URL 和 BACKUP_DIR");
const args = process.argv.slice(2);
const known = new Set(["--apply", "--dry-run"]);
const unknown = args.find((a) => a.startsWith("--") && !known.has(a));
if (unknown) throw Error("未知参数：" + unknown);
const apply = args.includes("--apply");
const id = args.find((a) => !a.startsWith("--"));
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await restoreFromBackup(pool, process.env.BACKUP_DIR, { id, apply });
} finally {
  await pool.end();
}
