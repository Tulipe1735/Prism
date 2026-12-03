import { setTimeout as sleep } from "node:timers/promises";
import {
  type ApprovalMode,
  type PermissionScope,
  RunnerCloseCode,
  type RunnerFrame,
  ServerFrame,
  type Shell,
  type ToolCall,
  type ToolCallId,
  type ToolResult,
} from "@prism/protocol";
import WebSocket from "ws";
import { decide } from "./core/decide.ts";
import { newInstructions } from "./core/instructions.ts";
import { cacheSkill } from "./core/skill-cache.ts";
import { execute, locate } from "./core/tools.ts";

export type ConnectionEnd = "revoked" | "replaced" | "stopped";

export interface ConnectionOptions {
  /** The Server's base URL, ending in `/`. */
  server: string;
  token: string;
  scope: PermissionScope;
  shell: Shell;
  version: string;
  signal: AbortSignal;
  log: (line: string) => void;
  /** A ping still unanswered at the next one drops the connection. */
  heartbeatMs?: number;
}

const HEARTBEAT_MS = 30_000;
const HANDSHAKE_TIMEOUT_MS = 15_000;
const MAX_BACKOFF_MS = 30_000;

/** Stays connected, reconnecting with backoff, until revoked, replaced or stopped. */
export async function serve(options: ConnectionOptions): Promise<ConnectionEnd> {
  let failures = 0;
  while (!options.signal.aborted) {
    const { code, opened } = await connectOnce(options);
    if (code === RunnerCloseCode.revoked) return "revoked";
    if (code === RunnerCloseCode.replaced) return "replaced";
    if (options.signal.aborted) break;
    failures = opened ? 0 : failures + 1;
    const delay = Math.min(1_000 * 2 ** failures, MAX_BACKOFF_MS);
    options.log(`Disconnected (${code}); reconnecting in ${delay / 1_000}s.`);
    await sleep(delay, undefined, { signal: options.signal }).catch(() => {});
  }
  return "stopped";
}

function connectOnce(
  options: ConnectionOptions,
): Promise<{ code: number; opened: boolean }> {
  const url = new URL("runner/connect", options.server);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(url, {
    headers: { authorization: `Bearer ${options.token}` },
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
  });
  const send = (frame: RunnerFrame): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };
  const calls = dispatcher(options, send);

  return new Promise((resolve) => {
    let opened = false;
    let answered = true;
    let heartbeat: NodeJS.Timeout | undefined;

    const stop = (): void => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1000);
      else ws.terminate();
    };
    const finish = (code: number): void => {
      clearInterval(heartbeat);
      options.signal.removeEventListener("abort", stop);
      calls.stopAll();
      resolve({ code, opened });
    };
    options.signal.addEventListener("abort", stop, { once: true });

    ws.on("open", () => {
      opened = true;
      send({ type: "hello", version: options.version, scope: options.scope });
      options.log(`Connected to ${url.host}.`);
      heartbeat = setInterval(() => {
        if (!answered) return ws.terminate();
        answered = false;
        ws.ping();
      }, options.heartbeatMs ?? HEARTBEAT_MS);
    });
    ws.on("pong", () => {
      answered = true;
    });
    ws.on("message", (data, isBinary) => {
      const frame = isBinary ? undefined : parseFrame(String(data));
      if (frame === undefined) ws.close(RunnerCloseCode.protocolError, "Invalid frame");
      else calls.handle(frame);
    });
    ws.on("unexpected-response", (request, response) => {
      // The Server refused the upgrade; 401 means it no longer accepts the token.
      finish(response.statusCode === 401 ? RunnerCloseCode.revoked : 1006);
      request.destroy();
    });
    ws.on("error", (error) => {
      if (!options.signal.aborted) options.log(`Connection error: ${error.message}`);
    });
    ws.on("close", (code) => finish(code));
  });
}

function parseFrame(text: string): ServerFrame | undefined {
  try {
    const parsed = ServerFrame.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

interface ActiveCall {
  controller: AbortController;
  /** Set while the call waits for the user's approval. */
  answer?: (granted: boolean) => void;
}

/** One connection's tool calls: decide, ask for approval, execute, report. */
function dispatcher(
  options: ConnectionOptions,
  send: (frame: RunnerFrame) => void,
): { handle: (frame: ServerFrame) => void; stopAll: () => void } {
  // Ask until the Server says otherwise.
  let mode: ApprovalMode = "ask";
  const active = new Map<ToolCallId, ActiveCall>();

  async function settle(
    id: ToolCallId,
    call: ToolCall,
    entry: ActiveCall,
    knownInstructions: Record<string, string> | undefined,
  ): Promise<ToolResult> {
    const target = await locate(call, options.scope.root);
    const decision = decide(call, target, {
      scope: options.scope,
      shell: options.shell,
      mode,
    });
    if (decision.verdict === "deny")
      return { outcome: "denied", reason: decision.reason };
    if (knownInstructions !== undefined) {
      const files = await newInstructions(
        options.scope.root,
        target,
        call.tool,
        knownInstructions,
      );
      if (files.length > 0) return { outcome: "instructions", files };
    }
    if (entry.controller.signal.aborted) return { outcome: "cancelled", text: "" };
    if (decision.verdict === "approval") {
      send({ type: "approval_required", id, reason: decision.reason });
      options.log(`Waiting for approval: ${summary(call)}`);
      const answer = await new Promise<boolean | "cancelled">((resolve) => {
        entry.answer = resolve;
        entry.controller.signal.addEventListener("abort", () => resolve("cancelled"));
      });
      entry.answer = undefined;
      if (answer === "cancelled") return { outcome: "cancelled", text: "" };
      if (!answer) return { outcome: "refused" };
    }
    return execute(call, target, {
      shell: options.shell,
      signal: entry.controller.signal,
      onOutput: (stream, chunk) => send({ type: "output", id, stream, chunk }),
    });
  }

  async function run({
    id,
    call,
    knownInstructions,
  }: Extract<ServerFrame, { type: "call" }>): Promise<void> {
    const entry: ActiveCall = { controller: new AbortController() };
    active.set(id, entry);
    const result = await settle(id, call, entry, knownInstructions).catch(
      (error: Error): ToolResult => ({
        outcome: "error",
        message: error.message,
      }),
    );
    active.delete(id);
    options.log(`${summary(call)} → ${result.outcome}`);
    send({ type: "result", id, result });
  }

  return {
    handle(frame) {
      switch (frame.type) {
        case "cache_skill":
          void cacheSkill(frame.skill).then(
            (directory) =>
              send({
                type: "result",
                id: frame.id,
                result: { outcome: "ok", text: directory },
              }),
            (error: unknown) =>
              send({
                type: "result",
                id: frame.id,
                result: { outcome: "error", message: String(error) },
              }),
          );
          return;
        case "call":
          if (!active.has(frame.id)) void run(frame);
          return;
        case "approval":
          active.get(frame.id)?.answer?.(frame.granted);
          return;
        case "cancel":
          active.get(frame.id)?.controller.abort();
          return;
        case "set_approval_mode":
          mode = frame.mode;
          options.log(`Approval mode: ${mode}.`);
      }
    },
    // The Server forgets calls on a lost connection; stop their processes too.
    stopAll() {
      for (const entry of active.values()) entry.controller.abort();
    },
  };
}

function summary(call: ToolCall): string {
  return call.tool === "run_command"
    ? `$ ${call.args.command}`
    : `${call.tool} ${call.args.path}`;
}
