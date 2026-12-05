import type { Accounts } from "./accounts.ts";
import type { RequestContext, Route, UserContext } from "./http.ts";
import {
  AcceptInviteRequest,
  AuthLinkToken,
  ResetPasswordRequest,
  SignInRequest,
} from "@prism/protocol";
import { HttpError, notFound, readJson } from "./http.ts";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

interface Attempt {
  at: number;
}

export function authRoutes(
  accounts: Accounts,
  now: () => number,
): {
  publicRoutes: Route<RequestContext>[];
  userRoutes: Route<UserContext>[];
} {
  const attemptsByEmail = new Map<string, Set<Attempt>>();
  let lastCleanup = now();

  function startAttempt(email: string): (failed: boolean) => void {
    const cutoff = now() - WINDOW_MS;
    function prune(attempts: Set<Attempt>): void {
      for (const attempt of attempts) {
        if (attempt.at <= cutoff) attempts.delete(attempt);
      }
    }
    if (lastCleanup <= cutoff) {
      for (const [email, attempts] of attemptsByEmail) {
        prune(attempts);
        if (attempts.size === 0) attemptsByEmail.delete(email);
      }
      lastCleanup = now();
    }
    const attempts = attemptsByEmail.get(email) ?? new Set<Attempt>();
    prune(attempts);
    if (attempts.size >= MAX_FAILURES) {
      throw new HttpError(
        429,
        "rate_limited",
        "Too many sign-in attempts. Try again later.",
      );
    }
    // Count pending checks so concurrent requests cannot bypass the limit.
    const attempt = { at: Infinity };
    attempts.add(attempt);
    attemptsByEmail.set(email, attempts);
    return (failed: boolean) => {
      if (failed) attempt.at = now();
      else attempts.delete(attempt);
      if (attempts.size === 0) attemptsByEmail.delete(email);
    };
  }

  function linkToken(params: Record<string, string>, what: string): string {
    const parsed = AuthLinkToken.safeParse(params.token);
    if (!parsed.success) throw notFound(what);
    return parsed.data;
  }

  const publicRoutes: Route<RequestContext>[] = [
    {
      path: "/auth/sign-in",
      method: "POST",
      handle: async ({ request }) => {
        const { email, password } = await readJson(request, SignInRequest);
        const finishAttempt = startAttempt(email);
        try {
          const token = await accounts.signIn(email, password);
          finishAttempt(false);
          return { status: 200, body: { token } };
        } catch (error) {
          finishAttempt(
            error instanceof HttpError && error.code === "invalid_credentials",
          );
          throw error;
        }
      },
    },
    {
      path: "/invites/:token",
      method: "GET",
      handle: async ({ params }) => {
        const email = await accounts.getInvite(linkToken(params, "Invite"));
        return { status: 200, body: { email } };
      },
    },
    {
      path: "/invites/:token",
      method: "POST",
      handle: async ({ request, params }) => {
        const inviteToken = linkToken(params, "Invite");
        const { name, password } = await readJson(request, AcceptInviteRequest);
        const token = await accounts.acceptInvite(inviteToken, name, password);
        return { status: 200, body: { token } };
      },
    },
    {
      path: "/password-resets/:token",
      method: "POST",
      handle: async ({ request, params }) => {
        const token = linkToken(params, "Password reset");
        const { password } = await readJson(request, ResetPasswordRequest);
        await accounts.resetPassword(token, password);
        return { status: 204 };
      },
    },
  ];

  const userRoutes: Route<UserContext>[] = [
    {
      path: "/auth/sign-out",
      method: "POST",
      handle: async ({ request }) => {
        await accounts.signOut(request);
        return { status: 204 };
      },
    },
    {
      path: "/me",
      method: "GET",
      handle: async ({ request }) => ({
        status: 200,
        body: await accounts.me(request),
      }),
    },
  ];
  return { publicRoutes, userRoutes };
}
