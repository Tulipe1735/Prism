import type { PermissionLevel, RunnerFrame, ToolCallId } from "@prism/protocol";
import type { ConnectionEnd } from "../src/connection.ts";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serve } from "../src/connection.ts";
import {
  type FakeServer,
  type FakeServerOptions,
  framesUntilResult,
  type RunnerSocket,
  startFakeServer,
} from "./fake-server.ts";

let sandbox: string;
let root: string;
let fake: FakeServer | undefined;
let stop: AbortController;
let running: Promise<ConnectionEnd> | undefined;

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(path.join(tmpdir(), "prism-connection-")));
  root = path.join(sandbox, "root");
  await mkdir(root);
  stop = new AbortController();
});

afterEach(async () => {
  stop.abort();
  await running;
  await fake?.close();
  fake = undefined;
  running = undefined;
  await rm(sandbox, { recursive: true, force: true });
});

const id = (value: string): ToolCallId => value as ToolCallId;

/** Starts a Runner against a fake Server and waits for its hello. */
async function connect(
  options: {
    level?: PermissionLevel;
    heartbeatMs?: number;
    server?: FakeServerOptions;
  } = {},
): Promise<{ socket: RunnerSocket; hello: RunnerFrame }> {
  fake = await startFakeServer(options.server);
  running = serve({
    server: fake.url,
    token: "runner-token",
    scope: { root, level: options.level ?? "root-write" },
    shell: "bash",
    version: "0.1.0",
    signal: stop.signal,
    log: () => {},
    heartbeatMs: options.heartbeatMs,
  });
  const socket = await fake.connections.next();
  return { socket, hello: await socket.frames.next() };
}

function stdout(frames: RunnerFrame[]): string {
  return frames
    .map((frame) =>
      frame.type === "output" && frame.stream === "stdout" ? frame.chunk : "",
    )
    .join("");
}

describe("a Runner connection", () => {
  it("authenticates with its token and says hello with its scope", async () => {
    const { socket, hello } = await connect();
    expect(socket.headers.authorization).toBe("Bearer runner-token");
    expect(hello).toEqual({
      type: "hello",
      version: "0.1.0",
      scope: { root, level: "root-write" },
    });
  });

  it("asks for approval in ask mode, then streams output and an ok result", async () => {
    const { socket } = await connect();
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: "echo hi" } },
    });

    expect(await socket.frames.next()).toEqual({
      type: "approval_required",
      id: "c1",
      reason: expect.any(String),
    });
    socket.send({ type: "approval", id: id("c1"), granted: true });

    const frames = await framesUntilResult(socket);
    expect(stdout(frames)).toBe("hi\n");
    expect(frames.at(-1)).toEqual({
      type: "result",
      id: "c1",
      result: { outcome: "ok", text: "hi\n", exitCode: 0 },
    });
  });

  it("reports a refused approval without running the command", async () => {
    const { socket } = await connect();
    const marker = path.join(root, "ran");
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: `touch ${marker}` } },
    });
    expect(await socket.frames.next()).toMatchObject({ type: "approval_required" });
    socket.send({ type: "approval", id: id("c1"), granted: false });

    expect(await socket.frames.next()).toEqual({
      type: "result",
      id: "c1",
      result: { outcome: "refused" },
    });
    expect(existsSync(marker)).toBe(false);
  });

  it("denies a write outside the root without asking", async () => {
    const { socket } = await connect();
    socket.send({
      type: "call",
      id: id("w1"),
      call: { tool: "write_file", args: { path: "../escaped.txt", content: "x" } },
    });

    expect(await socket.frames.next()).toEqual({
      type: "result",
      id: "w1",
      result: { outcome: "denied", reason: expect.any(String) },
    });
    expect(existsSync(path.join(sandbox, "escaped.txt"))).toBe(false);
  });

  it("writes and reads a file inside the root", async () => {
    const { socket } = await connect();
    socket.send({
      type: "call",
      id: id("w1"),
      call: { tool: "write_file", args: { path: "notes/a.txt", content: "hello\n" } },
    });
    expect(await socket.frames.next()).toMatchObject({ result: { outcome: "ok" } });

    socket.send({
      type: "call",
      id: id("r1"),
      call: { tool: "read_file", args: { path: "notes/a.txt" } },
    });
    expect(await socket.frames.next()).toEqual({
      type: "result",
      id: "r1",
      result: { outcome: "ok", text: "hello" },
    });
  });

  it("reports a missing file as an error", async () => {
    const { socket } = await connect();
    socket.send({
      type: "call",
      id: id("r1"),
      call: { tool: "read_file", args: { path: "missing.txt" } },
    });
    expect(await socket.frames.next()).toMatchObject({
      type: "result",
      result: { outcome: "error" },
    });
  });

  it("in auto mode runs ls directly but still asks for rm -r", async () => {
    const { socket } = await connect();
    socket.send({ type: "set_approval_mode", mode: "auto" });
    socket.send({
      type: "call",
      id: id("ls"),
      call: { tool: "run_command", args: { command: "ls" } },
    });
    const frames = await framesUntilResult(socket);
    expect(frames.some((frame) => frame.type === "approval_required")).toBe(false);
    expect(frames.at(-1)).toMatchObject({ result: { outcome: "ok", exitCode: 0 } });

    socket.send({
      type: "call",
      id: id("rm"),
      call: { tool: "run_command", args: { command: "rm -r build" } },
    });
    expect(await socket.frames.next()).toMatchObject({
      type: "approval_required",
      id: "rm",
    });
  });

  it("a read-only Runner denies commands", async () => {
    const { socket } = await connect({ level: "read-only" });
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: "ls" } },
    });
    expect(await socket.frames.next()).toMatchObject({ result: { outcome: "denied" } });
  });

  it("cancels a running command", async () => {
    const { socket } = await connect();
    socket.send({ type: "set_approval_mode", mode: "auto" });
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: "echo started; sleep 30" } },
    });
    expect(await socket.frames.next()).toMatchObject({
      type: "output",
      chunk: "started\n",
    });
    socket.send({ type: "cancel", id: id("c1") });

    expect(await socket.frames.next()).toEqual({
      type: "result",
      id: "c1",
      result: { outcome: "cancelled", text: "started\n" },
    });
  });

  it("cancels a call that waits for approval", async () => {
    const { socket } = await connect();
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: "ls" } },
    });
    expect(await socket.frames.next()).toMatchObject({ type: "approval_required" });
    socket.send({ type: "cancel", id: id("c1") });

    expect(await socket.frames.next()).toEqual({
      type: "result",
      id: "c1",
      result: { outcome: "cancelled", text: "" },
    });
  });

  it("times out a command", async () => {
    const { socket } = await connect();
    socket.send({ type: "set_approval_mode", mode: "auto" });
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: "sleep 30", timeoutMs: 200 } },
    });
    expect(await socket.frames.next()).toEqual({
      type: "result",
      id: "c1",
      result: { outcome: "timeout", text: "" },
    });
  });

  it("closes with protocolError on an invalid frame, then reconnects", async () => {
    const { socket } = await connect();
    socket.ws.send(
      JSON.stringify({ type: "call", id: "c1", call: { tool: "format_disk" } }),
    );
    expect(await socket.closed).toBe(4400);

    const again = await fake!.connections.next();
    expect(await again.frames.next()).toMatchObject({ type: "hello" });
  });

  it("kills running commands when the connection drops, then reconnects", async () => {
    const { socket } = await connect();
    socket.send({ type: "set_approval_mode", mode: "auto" });
    socket.send({
      type: "call",
      id: id("c1"),
      call: { tool: "run_command", args: { command: "sleep 30 & echo $!; wait" } },
    });
    const output = await socket.frames.next();
    const grandchild = Number(
      output.type === "output" ? output.chunk.trim() : Number.NaN,
    );

    socket.ws.terminate();

    const again = await fake!.connections.next();
    expect(await again.frames.next()).toMatchObject({ type: "hello" });
    expect(() => process.kill(grandchild, 0)).toThrow();
  });

  it("drops a silent connection and reconnects", async () => {
    await connect({ heartbeatMs: 100, server: { autoPong: false } });
    const again = await fake!.connections.next();
    expect(await again.frames.next()).toMatchObject({ type: "hello" });
  });

  it("stops for good when the Server revokes the token", async () => {
    const { socket } = await connect();
    socket.ws.close(4401);
    expect(await running).toBe("revoked");
  });

  it("stops when another connection replaces it", async () => {
    const { socket } = await connect();
    socket.ws.close(4409);
    expect(await running).toBe("replaced");
  });

  it("treats a 401 on the upgrade as revoked", async () => {
    fake = await startFakeServer({ rejectUpgrade: 401 });
    running = serve({
      server: fake.url,
      token: "stale",
      scope: { root, level: "root-write" },
      shell: "bash",
      version: "0.1.0",
      signal: stop.signal,
      log: () => {},
    });
    expect(await running).toBe("revoked");
  });
});
