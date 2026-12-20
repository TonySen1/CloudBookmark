import { writeFileSync } from "node:fs";
import type pg from "pg";
import { Backup } from "./backup.ts";
import { archiveNext } from "./archive.ts";
export type WorkerOptions = {
  heartbeatFile?: string;
  onError?: (message: string) => void;
};
// Background work (snapshot publishing + queued archiving) shared by the API's
// in-process fallback and the standalone Worker entrypoint.
// A session-level advisory lock elects exactly one active worker per database;
// extra workers stay on standby instead of racing on backups/archive jobs.
export function startWorker(
  pool: pg.Pool,
  root: string,
  options: WorkerOptions = {},
) {
  const backup = new Backup(pool, root);
  const report = (message: string) => {
    if (options.onError) options.onError(message);
    else console.error(message);
  };
  let closed = false,
    timer: NodeJS.Timeout | undefined,
    saving: Promise<unknown> | undefined,
    archiving: Promise<unknown> | undefined,
    locking: Promise<void> | undefined,
    lockClient: pg.PoolClient | undefined,
    beating = false,
    standbyLogged = false;
  const lastBeat = { at: 0 };
  function beat() {
    const file = options.heartbeatFile;
    if (!file || closed || beating) return;
    if (Date.now() - lastBeat.at < 5000) return;
    beating = true;
    try {
      writeFileSync(file, String(Date.now()));
      lastBeat.at = Date.now();
    } catch (e: any) {
      report("worker heartbeat: " + e.message);
    } finally {
      beating = false;
    }
  }
  async function acquire() {
    if (lockClient) return;
    let client: pg.PoolClient | undefined;
    try {
      client = await pool.connect();
      const locked = (
        await client.query(
          "select pg_try_advisory_lock(hashtext('cloudbookmark-worker')) ok",
        )
      ).rows[0]?.ok;
      if (!locked) {
        if (!standbyLogged) {
          standbyLogged = true;
          report("worker standby: another worker holds the task lock");
        }
        client.release();
        return;
      }
      lockClient = client;
      standbyLogged = false;
      client.on("error", (e) => {
        report("worker lock connection: " + e.message);
        if (lockClient === client) lockClient = undefined;
      });
      client.on("end", () => {
        if (lockClient === client) lockClient = undefined;
      });
    } catch (e) {
      try {
        client?.release();
      } catch {}
      throw e;
    }
  }
  function tick() {
    if (closed) return;
    beat();
    if (!lockClient) {
      locking ??= acquire()
        .catch((e) => report("worker lock: " + e.message))
        .finally(() => (locking = undefined));
      return;
    }
    saving ??= pool
      .query("select 1 from owner_account where backup_due<=now()")
      .then((r) => (r.rowCount ? backup.publish() : undefined))
      .catch((e) => report("backup " + e.message))
      .finally(() => (saving = undefined));
    if (process.env.ARCHIVE_ENABLED !== "false")
      archiving ??= archiveNext(pool)
        .catch((e) => report("archive " + e.message))
        .finally(() => (archiving = undefined));
  }
  async function close() {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    await Promise.allSettled([locking, saving, archiving]);
    try {
      if (
        lockClient &&
        (
          await pool.query(
            "select 1 from owner_account where dirty_since is not null",
          )
        ).rowCount
      )
        await backup.publish(true);
    } finally {
      const client = lockClient;
      lockClient = undefined;
      if (client) {
        try {
          await client.query(
            "select pg_advisory_unlock(hashtext('cloudbookmark-worker'))",
          );
        } catch {}
        client.release();
      }
    }
  }
  timer = setInterval(tick, 750);
  tick();
  return { close, tick };
}
