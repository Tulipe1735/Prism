import process from "node:process";
import pg from "pg";
import { createApp } from "./app.ts";
import { clerkAuthenticate } from "./auth.ts";
import { type Db, migrate } from "./db.ts";
import { openAiChat } from "./model.ts";
import { parseSecretKey } from "./secrets.ts";

const REQUIRED = [
  "PORT",
  "DATABASE_URL",
  "PRISM_SECRET_KEY",
  "CLERK_SECRET_KEY",
  "PRISM_WEB_ORIGIN",
] as const;

const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(
    `Missing environment variables: ${missing.join(", ")}. See apps/server/.env.example.`,
  );
  process.exit(1);
}
const env = Object.fromEntries(
  REQUIRED.map((name) => [name, process.env[name]!]),
) as Record<(typeof REQUIRED)[number], string>;

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const db: Db = pool;
  await migrate(db);

  const app = createApp({
    db,
    authenticate: clerkAuthenticate({
      secretKey: env.CLERK_SECRET_KEY,
      webOrigin: env.PRISM_WEB_ORIGIN,
    }),
    webOrigin: env.PRISM_WEB_ORIGIN,
    secretKey: parseSecretKey(env.PRISM_SECRET_KEY),
    streamChat: openAiChat,
  });
  app.server.listen(Number(env.PORT), () => {
    console.log(`Prism server listening on port ${env.PORT}`);
  });

  process.once("SIGTERM", () => {
    app.close();
    void pool.end();
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
