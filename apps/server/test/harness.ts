import type { AddressInfo } from "node:net";
import type { ChatEvent, ChatRequest, StreamChat } from "../src/model.ts";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
  type DeviceStartResponse,
  type DeviceTokenResponse,
  ModelToolCall,
  type PermissionScope,
  type RunnerDescription,
  type RunnerFrame,
  type RunnerId,
  ServerFrame,
  type SessionEvent,
  type SessionId,
} from "@prism/protocol";
import { WebSocket } from "ws";
import { createApp } from "../src/app.ts";
import { bearerToken, UserId } from "../src/auth.ts";
import { migrate } from "../src/db.ts";

export const WEB_ORIGIN = "https://prism.test";
export const MODEL_KEY = "sk-test-0123456789abcdef";
const WAIT_MS = 5_000;

let shared: Promise<PGlite> | undefined;

/** The one migrated database. Its first start takes seconds. */
export async function database(): Promise<PGlite> {
  shared ??= (async () => {
    const db = new PGlite();
    await migrate(db);
    return db;
  })();
  return shared;
}

export type Turn = (request: ChatRequest) => AsyncIterable<ChatEvent>;

/** A model that plays scripted turns and records every request it receives. */
export class FakeModel {
  readonly requests: ChatRequest[] = [];
  readonly #turns: Turn[] = [];

  script(...turns: Turn[]): void {
    this.#turns.push(...turns);
  }

  readonly stream: StreamChat = (request) => {
    this.requests.push(request);
    const turn = this.#turns.shift();
    if (turn === undefined) throw new Error("The model has no scripted turn left.");
    return turn(request);
  };
}

export function says(text: string): Turn {
  return async function* () {
    yield { type: "text", text };
  };
}

export function callsTool(
  id: string,
  name: string,
  args: Record<string, unknown>,
): Turn {
  return async function* () {
    yield {
      type: "tool_call",
      call: ModelToolCall.parse({ id, name, arguments: JSON.stringify(args) }),
    };
  };
}

/** Streams `text`, then waits until the task is cancelled. */
export function streamsUntilCancelled(text: string): Turn {
  return async function* (request) {
    yield { type: "text", text };
    await new Promise((_, reject) => {
      request.signal.addEventListener("abort", () => reject(request.signal.reason));
    });
  };
}

/** Resolves when `next` finds an item, or fails the test after WAIT_MS. */
class Queue<T> {
  readonly #items: T[] = [];
  #wake: () => void = () => {};

  push(item: T): void {
    this.#items.push(item);
    this.#wake();
  }

  get pending(): readonly T[] {
    return this.#items;
  }

  /** Removes and returns the first item that matches, skipping earlier ones. */
  async next(match: (item: T) => boolean = () => true, what = "item"): Promise<T> {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const index = this.#items.findIndex(match);
      if (index !== -1) return this.#items.splice(0, index + 1).at(-1)!;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`Timed out waiting for ${what}.`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }
}

export const DEFAULT_SCOPE: PermissionScope = {
  root: "/home/me/work",
  level: "root-write",
};

/** A Runner as the Server sees it: a real WebSocket client with a frame queue. */
export class FakeRunner {
  readonly frames = new Queue<ServerFrame>();
  readonly closed: Promise<{ code: number; reason: string }>;
  readonly #socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.on("message", (data) =>
      this.frames.push(ServerFrame.parse(JSON.parse(String(data)))),
    );
    this.closed = new Promise((resolve) => {
      socket.on("close", (code, reason) => resolve({ code, reason: String(reason) }));
    });
  }

  static async connect(url: string, token: string): Promise<FakeRunner> {
    const socket = new WebSocket(`${url.replace(/^http/, "ws")}/runner/connect`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const runner = new FakeRunner(socket);
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    return runner;
  }

  send(frame: RunnerFrame | Record<string, unknown>): void {
    this.#socket.send(JSON.stringify(frame));
  }

  async next<T extends ServerFrame["type"]>(
    type: T,
  ): Promise<Extract<ServerFrame, { type: T }>> {
    const frame = await this.frames.next(() => true, `a ${type} frame`);
    if (frame.type !== type)
      throw new Error(`Expected a ${type} frame, got ${JSON.stringify(frame)}.`);
    return frame as Extract<ServerFrame, { type: T }>;
  }

  /** Says hello and returns the approval mode the Server pushes back. */
  async hello(scope: PermissionScope = DEFAULT_SCOPE): Promise<string> {
    this.send({ type: "hello", version: "0.1.0", scope: { ...scope, sandbox: null } });
    return (await this.next("set_approval_mode")).mode;
  }

  close(): void {
    this.#socket.close();
  }
}

const WSL_RUNNER: RunnerDescription = {
  name: "laptop-wsl",
  environment: "wsl",
  shell: "bash",
};

/** The workbench's view of one session's event stream. */
export class EventStream {
  readonly events = new Queue<SessionEvent>();
  readonly #abort = new AbortController();

  static async open(
    url: string,
    user: string,
    sessionId: SessionId,
  ): Promise<EventStream> {
    const stream = new EventStream();
    const response = await fetch(`${url}/sessions/${sessionId}/events`, {
      headers: { authorization: `Bearer ${user}` },
      signal: stream.#abort.signal,
    });
    if (!response.ok || response.body === null)
      throw new Error(`Event stream failed with HTTP ${response.status}.`);
    void stream.#read(response.body);
    // The Server subscribes right after it sends the current status.
    await stream.events.next((event) => event.type === "status", "the first status");
    return stream;
  }

  async #read(body: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of body) {
        buffer += decoder.decode(chunk, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
          if (frame.startsWith("data: "))
            this.events.push(JSON.parse(frame.slice("data: ".length)) as SessionEvent);
        }
      }
    } catch {
      // Closed by the test.
    }
  }

  async next<T extends SessionEvent["type"]>(
    type: T,
    match: (event: Extract<SessionEvent, { type: T }>) => boolean = () => true,
  ): Promise<Extract<SessionEvent, { type: T }>> {
    return (await this.events.next(
      (event) =>
        event.type === type && match(event as Extract<SessionEvent, { type: T }>),
      `a ${type} event`,
    )) as Extract<SessionEvent, { type: T }>;
  }

  /** Waits for the task to end: the `idle` status after `running`. */
  async idle(): Promise<void> {
    await this.next("status", (event) => event.status === "idle");
  }

  close(): void {
    this.#abort.abort();
  }
}

export interface ApiResponse {
  status: number;
  // Tests read whatever the route returned.
  body: any;
}

export interface Harness {
  url: string;
  db: PGlite;
  model: FakeModel;
  /** Moves the Server's clock forward. */
  advanceClock: (ms: number) => void;
  api: (
    user: string | null,
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<ApiResponse>;
  /** Binds a Runner to `user` through the device flow; it is not connected yet. */
  registerRunner: (
    user: string,
    description?: RunnerDescription,
  ) => Promise<{ runnerId: RunnerId; token: string }>;
  /** A registered Runner that connected and said hello. */
  connectRunner: (
    user: string,
    description?: RunnerDescription,
  ) => Promise<{ runnerId: RunnerId; token: string; runner: FakeRunner }>;
  connect: (token: string) => Promise<FakeRunner>;
  setModel: (user: string) => Promise<void>;
  createSession: (user: string) => Promise<SessionId>;
  events: (user: string, sessionId: SessionId) => Promise<EventStream>;
  close: () => Promise<void>;
}

export async function startServer(): Promise<Harness> {
  const db = await database();
  await db.query(
    "truncate entries, sessions, model_settings, device_codes, runners, skills, mcp_connections",
  );
  const model = new FakeModel();
  let offset = 0;
  const app = createApp({
    db,
    // The bearer token is the user id.
    authenticate: async (request) => {
      const token = bearerToken(request);
      return token === null ? null : UserId.parse(token);
    },
    webOrigin: WEB_ORIGIN,
    secretKey: randomBytes(32),
    streamChat: model.stream,
    now: () => Date.now() + offset,
  });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const runners: FakeRunner[] = [];
  const streams: EventStream[] = [];

  const api: Harness["api"] = async (user, method, path, body) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(user === null ? {} : { authorization: `Bearer ${user}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    };
  };

  const connect: Harness["connect"] = async (token) => {
    const runner = await FakeRunner.connect(url, token);
    runners.push(runner);
    return runner;
  };

  const registerRunner: Harness["registerRunner"] = async (
    user,
    description = WSL_RUNNER,
  ) => {
    const start = (await api(null, "POST", "/runner/device", { runner: description }))
      .body as DeviceStartResponse;
    await api(user, "POST", "/device/approve", { userCode: start.userCode });
    const token = (
      await api(null, "POST", "/runner/device/token", { deviceCode: start.deviceCode })
    ).body as DeviceTokenResponse;
    if (token.status !== "approved")
      throw new Error("The device flow did not approve.");
    return { runnerId: token.runnerId, token: token.token };
  };

  return {
    url,
    db,
    model,
    advanceClock: (ms) => {
      offset += ms;
    },
    api,
    registerRunner,
    connect,
    connectRunner: async (user, description) => {
      const registered = await registerRunner(user, description);
      const runner = await connect(registered.token);
      await runner.hello();
      return { ...registered, runner };
    },
    setModel: async (user) => {
      await api(user, "PUT", "/settings/model", {
        baseUrl: "https://model.test/v1",
        model: "deepseek-flash",
        apiKey: MODEL_KEY,
      });
    },
    createSession: async (user) => (await api(user, "POST", "/sessions")).body.id,
    events: async (user, sessionId) => {
      const stream = await EventStream.open(url, user, sessionId);
      streams.push(stream);
      return stream;
    },
    close: async () => {
      for (const stream of streams) stream.close();
      for (const runner of runners) runner.close();
      app.close();
    },
  };
}
