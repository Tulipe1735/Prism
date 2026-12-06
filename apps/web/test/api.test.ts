import type { SessionEvent, SessionId } from "@prism/protocol";
import { RunnerId } from "@prism/protocol";
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError, createApiClient } from "../lib/api.ts";
import { returnPath, signInPath } from "../lib/auth-token.ts";

const sessionId = "s1" as SessionId;

const runner = {
  id: "r1",
  name: "wsl",
  environment: "wsl",
  shell: "bash",
  online: true,
  scope: { root: "/home/me/work", level: "root-write" },
  approvalMode: "ask",
  mcp: null,
  clis: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A response whose body arrives in exactly these reads. */
function streamResponse(reads: Array<string | Uint8Array>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const read of reads)
        controller.enqueue(typeof read === "string" ? encoder.encode(read) : read);
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

function clientWith(responses: Array<() => Response>) {
  const queue = [...responses];
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new TypeError("no more responses");
    return next();
  });
  const api = createApiClient({
    baseUrl: "https://prism.example/",
    getToken: async () => "tok_123",
    fetch,
  });
  return { api, fetch };
}

function sse(event: SessionEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

describe("api client", () => {
  it("calls the Server with the bearer token and returns parsed views", async () => {
    const { api, fetch } = clientWith([() => jsonResponse([runner])]);

    const runners = await api.listRunners();

    expect(runners).toEqual([runner]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://prism.example/runners");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok_123");
  });

  it("sends request bodies as JSON", async () => {
    const { api, fetch } = clientWith([() => new Response(null, { status: 204 })]);

    await api.answerApproval(sessionId, "call 1" as never, false);

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://prism.example/sessions/s1/approvals/call%201");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ granted: false });
  });

  it("rejects a response that does not match the protocol", async () => {
    const { api } = clientWith([() => jsonResponse([{ ...runner, online: "yes" }])]);

    const error = await api.listRunners().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 200, code: "invalid_response" });
  });

  it("surfaces the Server's ApiError", async () => {
    const { api } = clientWith([
      () => jsonResponse({ error: { code: "runner_not_found", message: "gone" } }, 404),
    ]);

    const error = await api
      .revokeRunner("r9" as never)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 404,
      code: "runner_not_found",
      message: "gone",
    });
  });

  it("imports a skill using only the Runner and CLI identity", async () => {
    const contentHash = "a".repeat(64);
    const skill = {
      id: "aba2388a-2520-4aec-ba09-da6ca75bc3b1",
      name: "cli-anything-demo",
      description: "Work with demo documents",
      enabled: true,
      source: {
        type: "runner",
        runnerId: "r1",
        cliName: "cli-anything-demo",
        sha256: contentHash,
      },
      contentHash,
    };
    const { api, fetch } = clientWith([() => jsonResponse(skill, 201)]);

    await expect(
      api.importRunnerSkill(RunnerId.parse("r1"), "cli-anything-demo"),
    ).resolves.toEqual(skill);

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(
      "https://prism.example/runners/r1/cli-anything/cli-anything-demo/import",
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("reports a non-ApiError failure by its status", async () => {
    const { api } = clientWith([
      () => new Response("<html>bad gateway</html>", { status: 502 }),
    ]);

    await expect(api.listSessions()).rejects.toMatchObject({
      status: 502,
      code: "http_error",
    });
  });

  it("reports an unreachable Server as status 0", async () => {
    const { api } = clientWith([]);

    await expect(api.listSessions()).rejects.toMatchObject({
      status: 0,
      code: "network",
    });
  });
});

describe("account calls", () => {
  function accountClient(token: string | null, response: () => Response) {
    const onUnauthorized = vi.fn();
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      response(),
    );
    const api = createApiClient({
      baseUrl: "https://prism.example",
      getToken: async () => token,
      onUnauthorized,
      fetch,
    });
    return { api, fetch, onUnauthorized };
  }

  it("signs in without a bearer token and returns the session token", async () => {
    const { api, fetch } = accountClient(null, () =>
      jsonResponse({ token: "tok_new" }),
    );

    await expect(api.signIn("me@prism.test", "correct horse")).resolves.toBe("tok_new");
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://prism.example/auth/sign-in");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "me@prism.test",
      password: "correct horse",
    });
  });

  it("reports a rejected session token so the page can return to sign-in", async () => {
    const { api, onUnauthorized } = accountClient("tok_old", () =>
      jsonResponse({ error: { code: "unauthorized", message: "Sign in first." } }, 401),
    );

    await expect(api.listSessions()).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it("keeps a failed sign-in on the page instead of treating it as an expired session", async () => {
    const { api, onUnauthorized } = accountClient(null, () =>
      jsonResponse({ error: { code: "invalid_credentials", message: "nope" } }, 401),
    );

    await expect(api.signIn("me@prism.test", "wrong password")).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("puts link tokens in the path", async () => {
    const { api, fetch } = accountClient(
      null,
      () => new Response(null, { status: 204 }),
    );

    await api.resetPassword("a/b", "new password");
    expect(fetch.mock.calls[0]![0]).toBe("https://prism.example/password-resets/a%2Fb");
  });
});

describe("sign-in return path", () => {
  it("returns to the page that needed a session", () => {
    expect(signInPath("/device?code=AB12")).toBe(
      "/sign-in?next=%2Fdevice%3Fcode%3DAB12",
    );
    expect(returnPath("/device?code=AB12")).toBe("/device?code=AB12");
  });

  it("refuses to leave the workbench origin", () => {
    for (const next of [undefined, "https://evil.test", "//evil.test", "/\\evil.test"])
      expect(returnPath(next)).toBe("/");
  });
});

describe("session event stream", () => {
  it("parses events whose lines and characters split across reads", async () => {
    const first = sse({ type: "text_delta", text: "看看提交" });
    const second = sse({ type: "status", status: "idle" });
    const bytes = new TextEncoder().encode(first + second);
    // Cut inside the first event's data line, inside "看" (3 bytes), and
    // between the two newlines that end the first event.
    const cutA = first.indexOf("text_delta");
    const cutB =
      new TextEncoder().encode(first.slice(0, first.indexOf("看"))).length + 1;
    const cutC = new TextEncoder().encode(first).length - 1;
    const controller = new AbortController();
    const events: SessionEvent[] = [];
    const { api } = clientWith([
      () =>
        streamResponse([
          bytes.slice(0, cutA),
          bytes.slice(cutA, cutB),
          bytes.slice(cutB, cutC),
          bytes.slice(cutC),
        ]),
    ]);

    await api.streamSessionEvents(sessionId, {
      signal: controller.signal,
      onOpen: async () => {},
      onEvent: (event) => {
        events.push(event);
        if (events.length === 2) controller.abort();
      },
    });

    expect(events).toEqual([
      { type: "text_delta", text: "看看提交" },
      { type: "status", status: "idle" },
    ]);
  });

  it("ignores comments and joins multi-line data", async () => {
    const controller = new AbortController();
    const events: SessionEvent[] = [];
    const { api } = clientWith([
      () =>
        streamResponse([
          ": keep-alive\r\n\r\n",
          'event: message\r\ndata: {"type":"error",\r\ndata: "message":"boom"}\r\n\r\n',
        ]),
    ]);

    await api.streamSessionEvents(sessionId, {
      signal: controller.signal,
      onOpen: async () => {},
      onEvent: (event) => {
        events.push(event);
        controller.abort();
      },
    });

    expect(events).toEqual([{ type: "error", message: "boom" }]);
  });

  it("reopens a dropped stream and loads the snapshot again before reading", async () => {
    const controller = new AbortController();
    const log: string[] = [];
    const { api, fetch } = clientWith([
      () => streamResponse([sse({ type: "text_delta", text: "a" })]),
      () => new Response("down", { status: 503 }),
      () => streamResponse([sse({ type: "text_delta", text: "b" })]),
    ]);

    await api.streamSessionEvents(sessionId, {
      signal: controller.signal,
      retryDelayMs: () => 0,
      onOpen: async () => {
        log.push("open");
      },
      onRetry: (error) => log.push(`retry ${error.code}`),
      onEvent: (event) => {
        log.push(event.type === "text_delta" ? event.text : event.type);
        if (log.includes("b")) controller.abort();
      },
    });

    expect(log).toEqual([
      "open",
      "a",
      "retry stream_closed",
      "retry http_error",
      "open",
      "b",
    ]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get("Accept")).toBe(
      "text/event-stream",
    );
  });

  it("stops on an event that does not match the protocol", async () => {
    const { api } = clientWith([
      () => streamResponse(['data: {"type":"telepathy"}\n\n']),
    ]);

    const error = await api
      .streamSessionEvents(sessionId, {
        signal: new AbortController().signal,
        onOpen: async () => {},
        onEvent: () => {},
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ code: "invalid_event" });
  });

  it("stops on a client error instead of retrying", async () => {
    const onRetry = vi.fn();
    const { api, fetch } = clientWith([
      () => jsonResponse({ error: { code: "not_found", message: "no session" } }, 404),
    ]);

    await expect(
      api.streamSessionEvents(sessionId, {
        signal: new AbortController().signal,
        onOpen: async () => {},
        onEvent: () => {},
        onRetry,
      }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(onRetry).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
