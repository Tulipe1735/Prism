import type { Auth, BetterAuthOptions, Session, User } from "better-auth";
import type { Dialect, Transaction } from "kysely";
import type { IncomingMessage } from "node:http";
import type { Authenticate } from "./auth.ts";
import { AuthEmail } from "@prism/protocol";
import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { bearer } from "better-auth/plugins/bearer";
import { Kysely, sql } from "kysely";
import { bearerToken, UserId } from "./auth.ts";
import { HttpError, notFound } from "./http.ts";
import { randomToken } from "./secrets.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const inviteIdentifier = (token: string): string => `prism-invite:${token}`;
// Better Auth's resetPassword API looks up this verification identifier.
const resetIdentifier = (token: string): string => `reset-password:${token}`;

export interface Accounts {
  authenticate: Authenticate;
  migrate: () => Promise<void>;
  close: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<string>;
  signOut: (request: IncomingMessage) => Promise<void>;
  me: (request: IncomingMessage) => Promise<{ email: string; name: string }>;
  issueInvite: (email: string) => Promise<string>;
  getInvite: (token: string) => Promise<string>;
  acceptInvite: (token: string, name: string, password: string) => Promise<string>;
  issuePasswordReset: (email: string) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<void>;
}

export function createAccounts(options: {
  dialect: Dialect;
  secret: string;
  webOrigin: string;
}): Accounts {
  const db = new Kysely<unknown>({ dialect: options.dialect });
  function createAuth(
    database: Kysely<unknown>,
    transaction: boolean,
  ): Auth<BetterAuthOptions> {
    return betterAuth<BetterAuthOptions>({
      database: { db: database, type: "postgres", transaction },
      // A scoped adapter already has an open transaction. Schema validation
      // uses its own connection, so leave it to the shared adapter.
      advanced: { database: { validateSchema: transaction } },
      secret: options.secret,
      baseURL: options.webOrigin,
      emailAndPassword: {
        enabled: true,
        minPasswordLength: 8,
        maxPasswordLength: 128,
        revokeSessionsOnPasswordReset: true,
      },
      plugins: [bearer({ requireSignature: true })],
      verification: { storeIdentifier: "hashed" },
      session: { cookieCache: { enabled: false } },
      telemetry: { enabled: false },
      logger: { level: "error" },
    });
  }
  const auth = createAuth(db, true);

  function sessionHeaders(request: IncomingMessage): Headers {
    const token = bearerToken(request);
    return new Headers(token === null ? {} : { authorization: `Bearer ${token}` });
  }

  function readSession(
    request: IncomingMessage,
  ): Promise<{ session: Session; user: User } | null> {
    return auth.api.getSession({
      headers: sessionHeaders(request),
      query: { disableRefresh: true },
    });
  }

  const authenticate: Authenticate = async (request) => {
    if (bearerToken(request) === null) return null;
    const session = await readSession(request);
    return session === null ? null : UserId.parse(session.user.id);
  };

  function sessionToken(headers: Headers): string {
    const token = headers.get("set-auth-token");
    if (!token) throw new Error("Better Auth did not issue a bearer token.");
    return token;
  }

  // Sign-up, password checks and resets for one account share a transaction
  // lock. A sign-in using an old password cannot issue a session after reset.
  async function lockAccount(trx: Transaction<unknown>, email: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${email}, 0))`.execute(trx);
  }

  async function findUser(email: string): Promise<User | null> {
    const { internalAdapter } = await auth.$context;
    return (await internalAdapter.findUserByEmail(email))?.user ?? null;
  }

  return {
    authenticate,
    migrate: async () => (await auth.$context).runMigrations(),
    close: async () => db.destroy(),

    signIn: async (email: string, password: string) => {
      try {
        return await db.transaction().execute(async (trx) => {
          await lockAccount(trx, email);
          const { headers } = await createAuth(trx, false).api.signInEmail({
            body: { email, password },
            returnHeaders: true,
          });
          return sessionToken(headers);
        });
      } catch (error) {
        if (isAPIError(error) && error.body?.code === "INVALID_EMAIL_OR_PASSWORD") {
          throw new HttpError(
            401,
            "invalid_credentials",
            "Email or password is incorrect.",
          );
        }
        throw error;
      }
    },

    signOut: async (request: IncomingMessage) => {
      const session = await readSession(request);
      if (session === null) return;
      const { internalAdapter } = await auth.$context;
      await internalAdapter.deleteSession(session.session.token);
    },

    me: async (request: IncomingMessage) => {
      const session = await readSession(request);
      if (session === null) throw new HttpError(401, "unauthorized", "Sign in first.");
      const { email, name } = session.user;
      return { email, name };
    },

    issueInvite: async (input: string) => {
      const email = AuthEmail.parse(input);
      if (await findUser(email))
        throw new Error("An account already exists for this email.");
      const token = randomToken();
      const { internalAdapter } = await auth.$context;
      await internalAdapter.createVerificationValue({
        identifier: inviteIdentifier(token),
        value: email,
        expiresAt: new Date(Date.now() + 7 * DAY_MS),
      });
      return token;
    },

    getInvite: async (token: string) => {
      const { internalAdapter } = await auth.$context;
      const invite = await internalAdapter.findVerificationValue(
        inviteIdentifier(token),
      );
      if (!invite || invite.expiresAt.getTime() <= Date.now()) throw notFound("Invite");
      return invite.value;
    },

    acceptInvite: async (token: string, name: string, password: string) =>
      db.transaction().execute(async (trx) => {
        const scopedAuth = createAuth(trx, false);
        const { internalAdapter } = await scopedAuth.$context;
        const invite = await internalAdapter.consumeVerificationValue(
          inviteIdentifier(token),
        );
        if (!invite) throw notFound("Invite");
        await lockAccount(trx, invite.value);
        try {
          const { headers } = await scopedAuth.api.signUpEmail({
            body: { email: invite.value, name, password },
            returnHeaders: true,
          });
          return sessionToken(headers);
        } catch (error) {
          if (
            isAPIError(error) &&
            error.body?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"
          ) {
            throw new HttpError(
              409,
              "account_exists",
              "An account already exists for this email.",
            );
          }
          throw error;
        }
      }),

    issuePasswordReset: async (input: string) => {
      const user = await findUser(AuthEmail.parse(input));
      if (!user) throw new Error("No account exists for this email.");
      const token = randomToken();
      const { internalAdapter } = await auth.$context;
      await internalAdapter.createVerificationValue({
        identifier: resetIdentifier(token),
        value: user.id,
        expiresAt: new Date(Date.now() + DAY_MS),
      });
      return token;
    },

    resetPassword: async (token: string, password: string) => {
      try {
        await db.transaction().execute(async (trx) => {
          const scopedAuth = createAuth(trx, false);
          const { internalAdapter } = await scopedAuth.$context;
          const verification = await internalAdapter.findVerificationValue(
            resetIdentifier(token),
          );
          if (!verification || verification.expiresAt.getTime() <= Date.now()) {
            throw notFound("Password reset");
          }
          const user = await internalAdapter.findUserById(verification.value);
          if (!user) throw notFound("Password reset");
          await lockAccount(trx, user.email);
          await scopedAuth.api.resetPassword({
            body: { token, newPassword: password },
          });
        });
      } catch (error) {
        if (isAPIError(error) && error.body?.code === "INVALID_TOKEN") {
          throw notFound("Password reset");
        }
        throw error;
      }
    },
  };
}
