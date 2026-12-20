import { createApp } from "./app.ts";
const app = await createApp(process.env.DATABASE_URL!, process.env.JWT_SECRET!);
for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => app.close());
console.log(
  await app.listen({
    host: process.env.HOST || "127.0.0.1",
    port: Number(process.env.PORT || 3789),
  }),
);
