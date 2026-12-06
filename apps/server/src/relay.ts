import type { Buffer } from "node:buffer";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { createHash, randomUUID } from "node:crypto";
import {
  type ApprovalMode,
  type CachedSkill,
  type OutputStream,
  type RunnerCliReport,
  RunnerCloseCode,
  RunnerFrame,
  type RunnerId,
  type RunnerMcpReport,
  type ServerFrame,
  type ToolCall,
  ToolCallId,
  type ToolResult,
} from "@prism/protocol";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import { bearerToken } from "./auth.ts";

export const RUNNER_CONNECT_PATH = "/runner/connect";

export type ReportedScope = Extract<RunnerFrame, { type: "hello" }>["scope"];

/** What the agent hears about one call while the Runner works on it. */
export interface CallHooks {
  /** The Runner needs the user's decision; `answer` relays it, at most once. */
  approvalRequired: (reason: string, answer: (granted: boolean) => void) => void;
  output: (stream: OutputStream, chunk: string) => void;
}

interface LiveCall {
  hooks: CallHooks;
  /** Output so far, returned as the result when the call is cancelled. */
  output: string;
  awaitingApproval: boolean;
  finish: (result: ToolResult) => void;
}

interface Connection {
  socket: WebSocket;
  /** Set by `hello`; until then the Runner is not online and takes no calls. */
  scope: ReportedScope | null;
  mcp: RunnerMcpReport | null;
  clis: RunnerCliReport;
  /** Keyed by a wire id the relay mints, never by a model's tool call id. */
  calls: Map<ToolCallId, LiveCall>;
  alive: boolean;
}

const MAX_KEPT_OUTPUT = 100_000;
const HEARTBEAT_MS = 30_000;

/**
 * Live Runner connections, one per Runner, in this process only. Every frame a
 * Runner sends is parsed with the protocol schema before it is acted on.
 */
export class Relay {
  readonly #wss = new WebSocketServer({ noServer: true });
  readonly #connections = new Map<RunnerId, Connection>();
  readonly #identify: (token: string) => Promise<RunnerId | null>;
  readonly #greet: (
    runnerId: RunnerId,
    scope: ReportedScope,
  ) => Promise<ApprovalMode | null>;
  readonly #heartbeat: ReturnType<typeof setInterval>;

  constructor(options: {
    /** The Runner a token belongs to; null when unknown or revoked. */
    identify: (token: string) => Promise<RunnerId | null>;
    /** Stores the reported scope; returns the approval mode, or null once revoked. */
    greet: (runnerId: RunnerId, scope: ReportedScope) => Promise<ApprovalMode | null>;
  }) {
    this.#identify = options.identify;
    this.#greet = options.greet;
    // A sleeping laptop leaves a half-open socket; drop it after one missed pong.
    this.#heartbeat = setInterval(() => {
      for (const [runnerId, connection] of this.#connections) {
        if (!connection.alive) {
          connection.socket.terminate();
          this.#end(runnerId, connection, "The Runner stopped responding.");
          continue;
        }
        connection.alive = false;
        connection.socket.ping();
      }
    }, HEARTBEAT_MS).unref();
  }

  /** Handles an HTTP upgrade on the Server; other paths are refused. */
  async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on("error", () => socket.destroy());
    if (
      new URL(request.url ?? "/", "http://localhost").pathname !== RUNNER_CONNECT_PATH
    ) {
      socket.destroy();
      return;
    }
    const token = bearerToken(request);
    const runnerId = token === null ? null : await this.#identify(token);
    this.#wss.handleUpgrade(request, socket, head, (ws) => {
      if (runnerId === null)
        ws.close(RunnerCloseCode.revoked, "Unknown or revoked token.");
      else this.#accept(runnerId, ws);
    });
  }

  reportedScope(runnerId: RunnerId): ReportedScope | null {
    return this.#connections.get(runnerId)?.scope ?? null;
  }

  mcpReport(runnerId: RunnerId): RunnerMcpReport | null {
    return this.#connections.get(runnerId)?.mcp ?? null;
  }

  cliReport(runnerId: RunnerId): RunnerCliReport | null {
    const connection = this.#connections.get(runnerId);
    return connection?.scope ? connection.clis : null;
  }

  /**
   * Runs one call on exactly this Runner. Resolves with the Runner's result, or
   * `unavailable` when it is offline or drops. Aborting sends `cancel` (or a
   * refusal while the call waits for approval) and resolves at once.
   */
  async call(
    runnerId: RunnerId,
    call: ToolCall | { skill: CachedSkill },
    hooks: CallHooks,
    signal: AbortSignal,
    knownInstructions: Record<string, string>,
  ): Promise<ToolResult> {
    if (signal.aborted) return { outcome: "cancelled", text: "" };
    const connection = this.#connections.get(runnerId);
    if (connection?.scope == null)
      return { outcome: "unavailable", message: "The Runner is offline." };
    const id = ToolCallId.parse(randomUUID());
    return new Promise((resolve) => {
      const live: LiveCall = {
        hooks,
        output: "",
        awaitingApproval: false,
        finish: (result) => {
          signal.removeEventListener("abort", abort);
          resolve(result);
        },
      };
      function abort(): void {
        if (connection?.calls.get(id) !== live) return;
        connection.calls.delete(id);
        if (live.awaitingApproval) {
          send(connection, { type: "approval", id, granted: false });
          live.finish({ outcome: "refused" });
        } else {
          send(connection, { type: "cancel", id });
          live.finish({ outcome: "cancelled", text: live.output });
        }
      }
      connection.calls.set(id, live);
      signal.addEventListener("abort", abort, { once: true });
      send(
        connection,
        "skill" in call
          ? { type: "cache_skill", id, skill: call.skill }
          : { type: "call", id, call, knownInstructions },
      );
      if (signal.aborted) abort();
    });
  }

  setApprovalMode(runnerId: RunnerId, mode: ApprovalMode): void {
    const connection = this.#connections.get(runnerId);
    if (connection !== undefined) send(connection, { type: "set_approval_mode", mode });
  }

  /** Closes the Runner's connection at once; its token no longer connects. */
  revoke(runnerId: RunnerId): void {
    const connection = this.#connections.get(runnerId);
    if (connection === undefined) return;
    connection.socket.close(RunnerCloseCode.revoked, "Revoked.");
    this.#end(runnerId, connection, "The Runner was revoked.");
  }

  close(): void {
    clearInterval(this.#heartbeat);
    for (const [runnerId, connection] of this.#connections) {
      connection.socket.terminate();
      this.#end(runnerId, connection, "The Server is shutting down.");
    }
    this.#wss.close();
  }

  #accept(runnerId: RunnerId, socket: WebSocket): void {
    const previous = this.#connections.get(runnerId);
    if (previous !== undefined) {
      previous.socket.close(
        RunnerCloseCode.replaced,
        "Replaced by a newer connection.",
      );
      this.#end(runnerId, previous, "The Runner reconnected.");
    }
    const connection: Connection = {
      socket,
      scope: null,
      mcp: null,
      clis: [],
      calls: new Map(),
      alive: true,
    };
    this.#connections.set(runnerId, connection);
    socket.on("pong", () => {
      connection.alive = true;
    });
    socket.on("message", (data) => this.#receive(runnerId, connection, data));
    socket.on("close", () =>
      this.#end(runnerId, connection, "The Runner disconnected."),
    );
  }

  #receive(runnerId: RunnerId, connection: Connection, data: RawData): void {
    // A replaced or failed connection may still deliver frames while it closes.
    if (this.#connections.get(runnerId) !== connection) return;
    let frame: RunnerFrame;
    try {
      frame = RunnerFrame.parse(JSON.parse(String(data)));
    } catch {
      this.#protocolError(runnerId, connection, "Invalid frame.");
      return;
    }
    if (frame.type === "hello") {
      if (connection.scope !== null) {
        this.#protocolError(runnerId, connection, "hello was already sent.");
        return;
      }
      connection.scope = frame.scope;
      this.#greet(runnerId, frame.scope).then(
        (mode) => {
          // Revoked between the token check and this hello.
          if (mode === null) {
            connection.socket.close(RunnerCloseCode.revoked, "Revoked.");
            this.#end(runnerId, connection, "The Runner was revoked.");
          } else {
            send(connection, { type: "set_approval_mode", mode });
          }
        },
        (error: unknown) => {
          console.error(error);
          connection.socket.close(1011, "Could not register the Runner.");
        },
      );
      return;
    }
    if (connection.scope === null) {
      this.#protocolError(runnerId, connection, "hello must come first.");
      return;
    }
    if (frame.type === "mcp_servers") {
      const { servers, error } = frame;
      connection.mcp = { servers, error };
      return;
    }
    if (frame.type === "cli_anything") {
      if (
        frame.clis.some(
          ({ skill }) =>
            skill.status === "available" &&
            createHash("sha256").update(skill.text).digest("hex") !== skill.sha256,
        )
      ) {
        this.#protocolError(
          runnerId,
          connection,
          "CLI skill hash does not match its text.",
        );
        return;
      }
      connection.clis = frame.clis;
      return;
    }
    // A frame for a call that already ended (cancelled, say) is ignored.
    const call = connection.calls.get(frame.id);
    if (call === undefined) return;
    switch (frame.type) {
      case "approval_required":
        call.awaitingApproval = true;
        call.hooks.approvalRequired(frame.reason, (granted) => {
          if (connection.calls.get(frame.id) !== call || !call.awaitingApproval) return;
          call.awaitingApproval = false;
          send(connection, { type: "approval", id: frame.id, granted });
        });
        break;
      case "output":
        call.output = (call.output + frame.chunk).slice(-MAX_KEPT_OUTPUT);
        call.hooks.output(frame.stream, frame.chunk);
        break;
      case "result":
        connection.calls.delete(frame.id);
        call.finish(frame.result);
        break;
    }
  }

  #protocolError(runnerId: RunnerId, connection: Connection, reason: string): void {
    connection.socket.close(RunnerCloseCode.protocolError, reason);
    this.#end(runnerId, connection, `The Runner broke the protocol: ${reason}`);
  }

  /** Forgets a connection and fails its calls; safe to call more than once. */
  #end(runnerId: RunnerId, connection: Connection, message: string): void {
    if (this.#connections.get(runnerId) === connection)
      this.#connections.delete(runnerId);
    for (const call of connection.calls.values())
      call.finish({ outcome: "unavailable", message });
    connection.calls.clear();
  }
}

function send(connection: Connection, frame: ServerFrame): void {
  connection.socket.send(JSON.stringify(frame));
}
