import pg from "pg";
import { migrate } from "../api/schema.ts";
import { startWorker } from "../api/worker.ts";
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw Error("Worker 需要 DATABASE_URL");
const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE || "/tmp/cloudbookmark-worker.heartbeat";
const pool = new pg.Pool({ connectionString });
// Wait for / apply migrations (serialized with API/restore by an advisory lock).
await migrate(pool);
const worker = startWorker(pool, process.env.BACKUP_DIR || "/backups/realtime", {
  heartbeatFile,
});
console.log(
  JSON.stringify({
    worker: "started",
    archive: process.env.ARCHIVE_ENABLED !== "false",
    heartbeatFile,
  }),
);
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(JSON.stringify({ worker: "stopping", signal }));
  try {
    await worker.close();
    await pool.end();
    process.exit(0);
  } catch (e: any) {
    console.error("worker shutdown failed:", e?.message || e);
    process.exit(1);
  }
}
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => void shutdown(s));
