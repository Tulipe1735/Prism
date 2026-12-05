import process from "node:process";
import { AuthEmail } from "@prism/protocol";
import { PostgresDialect } from "kysely";
import pg from "pg";
import { createAccounts } from "./accounts.ts";

async function main(): Promise<void> {
  const [command, input, ...extra] = process.argv.slice(2);
  const email = AuthEmail.safeParse(input);
  if (
    (command !== "invite" && command !== "reset-password") ||
    !email.success ||
    extra.length !== 0
  ) {
    throw new Error(
      "Usage: pnpm --filter @prism/server <invite|reset-password> <email>",
    );
  }
  const { DATABASE_URL, PRISM_AUTH_SECRET, PRISM_WEB_ORIGIN } = process.env;
  if (!DATABASE_URL || !PRISM_AUTH_SECRET || !PRISM_WEB_ORIGIN) {
    throw new Error(
      "Set DATABASE_URL, PRISM_AUTH_SECRET and PRISM_WEB_ORIGIN. See apps/server/.env.example.",
    );
  }
  const url = new URL(PRISM_WEB_ORIGIN);
  const accounts = createAccounts({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString: DATABASE_URL }),
    }),
    secret: PRISM_AUTH_SECRET,
    webOrigin: url.origin,
  });
  try {
    const token =
      command === "invite"
        ? await accounts.issueInvite(email.data)
        : await accounts.issuePasswordReset(email.data);
    url.pathname = `/${command}/${token}`;
    console.log(url.href);
  } finally {
    await accounts.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
