import { AuthTokenResponse, InviteView, MeView } from "@prism/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomToken } from "../src/secrets.ts";
import { type ApiResponse, type Harness, startServer, WEB_ORIGIN } from "./harness.ts";

const PASSWORD = "fixture password";
const NEW_PASSWORD = "replacement password";

describe("workbench auth", () => {
  let h: Harness;

  beforeEach(async () => {
    h = await startServer();
  });
  afterEach(async () => {
    await h.close();
  });

  function signIn(email: string, password = PASSWORD): Promise<ApiResponse> {
    return h.api(null, "POST", "/auth/sign-in", { email, password });
  }

  function accept(
    invite: string,
    name: string,
    password = PASSWORD,
  ): Promise<ApiResponse> {
    return h.api(null, "POST", `/invites/${invite}`, { name, password });
  }

  async function tokenFrom(reply: Promise<ApiResponse>): Promise<string> {
    const { status, body } = await reply;
    expect(status).toBe(200);
    return AuthTokenResponse.parse(body).token;
  }

  it("signs in with a normalized email and returns the current account across origins", async () => {
    const token = await tokenFrom(signIn("  ALICE@Prism.Test "));
    const preflight = await fetch(`${h.url}/auth/sign-in`, {
      method: "OPTIONS",
      headers: {
        origin: WEB_ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(WEB_ORIGIN);
    expect(preflight.headers.get("access-control-allow-headers")).toContain(
      "content-type",
    );

    const me = await fetch(`${h.url}/me`, {
      headers: { origin: WEB_ORIGIN, authorization: `Bearer ${token}` },
    });
    expect(me.status).toBe(200);
    expect(me.headers.get("access-control-allow-origin")).toBe(WEB_ORIGIN);
    expect(me.headers.get("set-cookie")).toBeNull();
    expect(MeView.parse(await me.json())).toEqual({
      email: "alice@prism.test",
      name: "alice",
    });
  });

  it("returns the same error for wrong passwords and unknown emails", async () => {
    const wrongPassword = await signIn("alice@prism.test", "incorrect password");
    const unknownEmail = await signIn("missing@prism.test", "incorrect password");
    expect(wrongPassword).toEqual(unknownEmail);
    expect(wrongPassword).toMatchObject({
      status: 401,
      body: { error: { code: "invalid_credentials" } },
    });
  });

  it("limits concurrent failures per normalized email for 15 minutes", async () => {
    const failures = await Promise.all(
      Array.from({ length: 10 }, () =>
        signIn("ALICE@Prism.Test", "incorrect password"),
      ),
    );
    for (const failure of failures) expect(failure.status).toBe(401);
    expect(await signIn(" alice@prism.test ")).toMatchObject({
      status: 429,
      body: { error: { code: "rate_limited" } },
    });
    expect((await signIn("bob@prism.test")).status).toBe(200);
    h.advanceClock(15 * 60 * 1000);
    expect((await signIn("alice@prism.test")).status).toBe(200);
  });

  it("issues a hashed seven-day invite and uses its email even if the body supplies another", async () => {
    const email = "invited@prism.test";
    const start = Date.now();
    const invite = await h.accounts.issueInvite(" Invited@Prism.Test ");
    const {
      rows: [stored],
    } = await h.db.query<{ identifier: string; expiresAt: Date }>(
      'select identifier, "expiresAt" from verification where value = $1',
      [email],
    );
    expect(stored?.identifier).toMatch(/^[\w-]{43}$/);
    expect(stored?.identifier).not.toContain(invite);
    expect(stored!.expiresAt.getTime() - start).toBeGreaterThanOrEqual(7 * 86_400_000);

    const details = await h.api(null, "GET", `/invites/${invite}`);
    expect(details.status).toBe(200);
    expect(InviteView.parse(details.body)).toEqual({ email });
    const token = await tokenFrom(
      h.api(null, "POST", `/invites/${invite}`, {
        email: "other@prism.test",
        name: "Invited",
        password: PASSWORD,
      }),
    );
    expect(await h.request(token, "GET", "/me")).toEqual({
      status: 200,
      body: { email, name: "Invited" },
    });
    expect((await h.api(null, "GET", `/invites/${invite}`)).status).toBe(404);
    expect((await accept(invite, "Again")).status).toBe(404);
    await expect(h.accounts.issueInvite(email.toUpperCase())).rejects.toThrow(
      "already exists",
    );
  });

  it("allows only one concurrent acceptance of an invite", async () => {
    const invite = await h.accounts.issueInvite("concurrent@prism.test");
    const results = await Promise.all([
      accept(invite, "First"),
      accept(invite, "Second"),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 404]);
  });

  it("rejects expired, unknown, and malformed invites", async () => {
    const email = "expired@prism.test";
    const expired = await h.accounts.issueInvite(email);
    await h.db.query(
      `update verification set "expiresAt" = now() - interval '1 second' where value = $1`,
      [email],
    );
    for (const invite of [expired, randomToken(), "bad-token"]) {
      expect((await h.api(null, "GET", `/invites/${invite}`)).status).toBe(404);
      expect((await accept(invite, "Expired")).status).toBe(404);
    }
  });

  it("validates the password length and account fields", async () => {
    const invite = await h.accounts.issueInvite("lengths@prism.test");
    for (const password of ["1234567", "x".repeat(129)]) {
      expect((await accept(invite, "Lengths", password)).status).toBe(400);
      expect((await signIn("alice@prism.test", password)).status).toBe(400);
      expect(
        (await h.api(null, "POST", `/password-resets/${randomToken()}`, { password }))
          .status,
      ).toBe(400);
    }
    expect((await accept(invite, "   ")).status).toBe(400);
    expect((await signIn("invalid email")).status).toBe(400);
    expect((await accept(invite, "Lengths", "x".repeat(128))).status).toBe(200);
  });

  it("resets the password once, revokes every session, and leaves other users signed in", async () => {
    const email = "reset@prism.test";
    const first = await tokenFrom(accept(await h.accounts.issueInvite(email), "Reset"));
    const second = await tokenFrom(signIn(email));
    await expect(h.accounts.issuePasswordReset("missing@prism.test")).rejects.toThrow(
      "No account",
    );
    const start = Date.now();
    const reset = await h.accounts.issuePasswordReset(email.toUpperCase());
    const {
      rows: [stored],
    } = await h.db.query<{ identifier: string; expiresAt: Date }>(
      'select identifier, "expiresAt" from verification join "user" on verification.value = "user".id where email = $1',
      [email],
    );
    expect(stored?.identifier).toMatch(/^[\w-]{43}$/);
    expect(stored?.identifier).not.toContain(reset);
    expect(stored!.expiresAt.getTime() - start).toBeGreaterThanOrEqual(86_400_000);

    const redeem = (): Promise<ApiResponse> =>
      h.api(null, "POST", `/password-resets/${reset}`, { password: NEW_PASSWORD });
    const results = await Promise.all([redeem(), redeem()]);
    expect(results.map(({ status }) => status).sort()).toEqual([204, 404]);
    for (const token of [first, second]) {
      expect((await h.request(token, "GET", "/me")).status).toBe(401);
    }
    expect((await h.api("bob", "GET", "/me")).status).toBe(200);
    expect((await signIn(email)).status).toBe(401);
    expect((await signIn(email, NEW_PASSWORD)).status).toBe(200);
  });

  it("rejects expired and unknown password resets", async () => {
    const email = "expired-reset@prism.test";
    await tokenFrom(accept(await h.accounts.issueInvite(email), "Expired reset"));
    const reset = await h.accounts.issuePasswordReset(email);
    await h.db.query(
      `update verification set "expiresAt" = now() - interval '1 second'
       where value = (select id from "user" where email = $1)`,
      [email],
    );
    for (const token of [reset, randomToken(), "bad-token"]) {
      expect(
        (
          await h.api(null, "POST", `/password-resets/${token}`, {
            password: NEW_PASSWORD,
          })
        ).status,
      ).toBe(404);
    }
    expect((await signIn(email)).status).toBe(200);
  });

  it("signs out the current token and rejects revoked, expired, unsigned, and garbage bearers", async () => {
    const token = await tokenFrom(signIn("alice@prism.test"));
    const expired = await tokenFrom(signIn("alice@prism.test"));
    const unsigned = expired.split(".")[0]!;
    expect((await h.request(unsigned, "GET", "/me")).status).toBe(401);
    expect((await h.request(token, "POST", "/auth/sign-out")).status).toBe(204);
    expect((await h.request(expired, "GET", "/me")).status).toBe(200);
    await h.db.query(
      `update session set "expiresAt" = now() - interval '1 second' where token = $1`,
      [unsigned],
    );
    for (const bearer of [token, expired, "garbage", "fake.signature"]) {
      expect(await h.request(bearer, "GET", "/me")).toMatchObject({
        status: 401,
        body: { error: { code: "unauthorized" } },
      });
    }
  });

  it("does not expose public sign-up or Better Auth HTTP endpoints", async () => {
    for (const [method, path] of [
      ["POST", "/auth/sign-up"],
      ["POST", "/auth/request-password-reset"],
      ["POST", "/api/auth/sign-up/email"],
      ["POST", "/api/auth/sign-in/email"],
      ["POST", "/api/auth/request-password-reset"],
      ["POST", "/api/auth/reset-password"],
      ["GET", "/api/auth/get-session"],
    ] as const) {
      const body =
        method === "POST"
          ? { email: "alice@prism.test", password: PASSWORD }
          : undefined;
      expect((await h.api(null, method, path, body)).status).toBe(401);
      expect((await h.api("alice", method, path, body)).status).toBe(404);
    }
  });
});
