import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { join } from "node:path";
export async function startPostgres(
  root: string,
  password: string,
  port: number,
) {
  const databaseDir = join(root, "postgres");
  const db = new EmbeddedPostgres({
    databaseDir,
    password,
    user: "postgres",
    port,
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    postgresFlags: ["-h", "127.0.0.1"],
    onLog: () => {},
  });
  if (!existsSync(join(databaseDir, "PG_VERSION"))) await db.initialise();
  await db.start();
  return {
    stop: () => db.stop(),
    url:
      "postgresql://postgres:" + password + "@127.0.0.1:" + port + "/postgres",
  };
}
