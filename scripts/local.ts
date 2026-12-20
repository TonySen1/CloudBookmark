import { randomBytes } from "node:crypto";
import { mkdirSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { startPostgres } from "./postgres.ts";
import { createApp } from "../apps/api/app.ts";
const root = join(
  process.env.LOCALAPPDATA || homedir(),
  "CloudBookmark",
  "dev",
);
mkdirSync(root, { recursive: true });
const file = join(root, "secrets.json");
const random = () => randomBytes(32).toString("hex");
if (!existsSync(file))
  writeFileSync(file, JSON.stringify({ db: random(), jwt: random() }), {
    flag: "wx",
    mode: 0o600,
  });
const cfg = JSON.parse(readFileSync(file, "utf8"));
process.env.BACKUP_DIR = join(root, "backups");
const pg = await startPostgres(root, cfg.db, 55439);
try {
  const app = await createApp(pg.url, cfg.jwt);

  console.log(await app.listen({ host: "127.0.0.1", port: 13789 }));
  for (const s of ["SIGTERM", "SIGINT"])
    process.once(s, async () => {
      await app.close();
      await pg.stop();
    });
} catch (e) {
  await pg.stop();
  throw e;
}
