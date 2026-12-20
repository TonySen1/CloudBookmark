import { readFileSync } from "node:fs";
import type pg from "pg";
// Serialize schema setup across API, Worker and restore CLI with a transaction lock
// so concurrent startups never race on CREATE TABLE / ALTER TABLE.
export async function migrate(pool: pg.Pool) {
  const sql = [
    readFileSync(new URL("../../packages/db/001.sql", import.meta.url), "utf8"),
    readFileSync(new URL("../../packages/db/002.sql", import.meta.url), "utf8"),
  ];
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      "select pg_advisory_xact_lock(hashtext('cloudbookmark-schema'))",
    );
    for (const statements of sql) await client.query(statements);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
