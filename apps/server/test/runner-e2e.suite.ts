/**
 * The real Runner CLI against the real Server: device binding, ask and auto
 * approval, a denied write, and revocation. Only Clerk and the model are faked.
 */
import type {
  PendingApproval,
  RunnerId,
  RunnerView,
  SessionEvent,
  SessionId,
  ToolResult,
} from "@prism/protocol";
import { Buffer } from "node:buffer";
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  callsTool,
  type EventStream,
  type Harness,
  says,
  startServer,
} from "./harness.ts";

const NATIVE_RUNNER = fileURLToPath(new URL("../../runner/native/", import.meta.url));
const WAIT_MS = 10_000;

let h: Harness;
let home: string;
let root: string;
let cli: ChildProcess;
let output: string;
let exited: Promise<number | null>;

async function until<T>(what: string, probe: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${what}. Runner output:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function runners(): Promise<RunnerView[]> {
  return (await h.api("alice", "GET", "/runners")).body;
}

describe("real Runner CLI", () => {
  let binaries: string;
  let binary: string;

  beforeAll(async () => {
    binaries = await mkdtemp(path.join(tmpdir(), "prism-e2e-bin-"));
    binary = path.join(binaries, "prism-runner");
    await promisify(execFile)("go", ["build", "-o", binary, "."], {
      cwd: NATIVE_RUNNER,
    });
  }, 120_000);

  afterAll(async () => {
    if (binaries) await rm(binaries, { recursive: true, force: true });
  });

  beforeEach(async () => {
    h = await startServer();
    await h.setModel("alice");
    home = await mkdtemp(path.join(tmpdir(), "prism-e2e-home-"));
    root = await realpath(await mkdtemp(path.join(tmpdir(), "prism-e2e-root-")));
    await mkdir(path.join(root, "junk"));
    await writeFile(path.join(root, "notes.txt"), "hello\n");

    output = "";
    cli = spawn(binary, ["connect", "--server", h.url, "--name", "e2e-runner"], {
      env: { ...process.env, HOME: home },
      stdio: ["pipe", "pipe", "pipe"],
    });
    cli.stdout!.on("data", (chunk) => (output += String(chunk)));
    cli.stderr!.on("data", (chunk) => (output += String(chunk)));
    exited = new Promise((resolve) => cli.once("exit", resolve));
    cli.stdin!.end(`${root}\nroot-write\n`);

    const userCode = await until(
      "the device code",
      async () => /enter the code (\S+)/.exec(output)?.[1],
    );
    const approved = await h.api("alice", "POST", "/device/approve", { userCode });
    expect(approved.status).toBe(200);
  });

  afterEach(async () => {
    if (cli.exitCode === null) cli.kill();
    await exited;
    await h.close();
    await rm(home, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  });

  async function online(): Promise<RunnerId> {
    const runner = await until("the Runner to come online", async () =>
      (await runners()).find((r) => r.name === "e2e-runner" && r.online),
    );
    expect(runner.scope).toEqual({ root, level: "root-write" });
    return runner.id;
  }

  async function session(): Promise<{ id: SessionId; events: EventStream }> {
    const id = await h.createSession("alice");
    return { id, events: await h.events("alice", id) };
  }

  async function send(id: SessionId, text: string): Promise<void> {
    const response = await h.api("alice", "POST", `/sessions/${id}/messages`, { text });
    expect(response.status).toBe(202);
  }

  async function approve(
    id: SessionId,
    events: EventStream,
    granted: boolean,
  ): Promise<PendingApproval> {
    const { approval } = await events.next("approval_requested");
    const answer = await h.api(
      "alice",
      "POST",
      `/sessions/${id}/approvals/${encodeURIComponent(approval.toolCallId)}`,
      { granted },
    );
    expect(answer.status).toBe(204);
    return approval;
  }

  async function toolResult(events: EventStream): Promise<ToolResult> {
    const { entry } = await events.next(
      "entry",
      (event) => event.entry.body.kind === "tool_result",
    );
    if (entry.body.kind !== "tool_result") throw new Error("unreachable");
    return entry.body.result;
  }

  it("binds, then runs an approved command and streams its output", async () => {
    const runnerId = await online();
    const { id, events } = await session();
    h.model.script(
      callsTool("call-1", "run_command", {
        runner: runnerId,
        command: "cat notes.txt",
      }),
      says("The file says hello."),
    );
    await send(id, "What is in notes.txt?");

    const approval = await approve(id, events, true);
    expect(approval.runnerName).toBe("e2e-runner");
    const chunk = await events.next("tool_output");
    expect(chunk.chunk).toContain("hello");
    expect(await toolResult(events)).toMatchObject({ outcome: "ok", exitCode: 0 });
    await events.idle();

    const config = JSON.parse(
      await readFile(path.join(home, ".prism-runner", "config.json"), "utf8"),
    );
    expect(config).toMatchObject({ runnerId, root, level: "root-write" });
  });

  it("auto mode runs a plain command directly and still asks before rm -r", async () => {
    const runnerId = await online();
    const patched = await h.api("alice", "PATCH", `/runners/${runnerId}`, {
      approvalMode: "auto",
    });
    expect(patched.status).toBe(200);
    const { id, events } = await session();
    h.model.script(
      callsTool("call-ls", "run_command", { runner: runnerId, command: "ls" }),
      callsTool("call-rm", "run_command", { runner: runnerId, command: "rm -r junk" }),
      says("Done."),
    );
    await send(id, "List, then delete junk.");

    expect(await toolResult(events)).toMatchObject({ outcome: "ok", exitCode: 0 });
    const approval = await approve(id, events, false);
    expect(approval.call).toEqual({
      tool: "run_command",
      args: { command: "rm -r junk" },
    });
    expect(await toolResult(events)).toEqual({ outcome: "refused" });
    await events.idle();
    expect(existsSync(path.join(root, "junk"))).toBe(true);
    const requested = events.events.pending.filter(
      (event: SessionEvent) => event.type === "approval_requested",
    );
    expect(requested).toHaveLength(0);
  });

  it("denies a write outside the root without asking", async () => {
    const runnerId = await online();
    const outside = path.join(home, "outside.txt");
    const { id, events } = await session();
    h.model.script(
      callsTool("call-w", "write_file", {
        runner: runnerId,
        path: outside,
        content: "x",
      }),
      says("I could not write there."),
    );
    await send(id, "Write outside.");

    expect(await toolResult(events)).toMatchObject({ outcome: "denied" });
    await events.idle();
    expect(existsSync(outside)).toBe(false);
  });

  it("loads scoped instructions before allowing the model to write", async () => {
    const runnerId = await online();
    const nested = path.join(root, "nested");
    await mkdir(path.join(nested, "linked"), { recursive: true });
    await writeFile(path.join(root, "AGENTS.md"), "Root instruction");
    await writeFile(path.join(nested, "AGENTS.md"), "Nested instruction");
    const outside = path.join(home, "AGENTS.md");
    await writeFile(outside, "Outside instruction");
    await symlink(outside, path.join(nested, "linked", "AGENTS.md"));
    const { id, events } = await session();
    const target = "nested/linked/result.txt";
    h.model.script(
      callsTool("initial", "write_file", {
        runner: runnerId,
        path: target,
        content: "old",
      }),
      async function* (request) {
        const instructions = request.messages.at(-1)?.content;
        expect(instructions).toMatch(/Root instruction[\s\S]*Nested instruction/);
        expect(instructions).not.toContain("Outside instruction");
        expect(existsSync(path.join(root, target))).toBe(false);
        yield* callsTool("revised", "write_file", {
          runner: runnerId,
          path: target,
          content: "revised",
        })(request);
      },
      says("Saved."),
    );
    await send(id, "Write result.txt.");
    expect(await toolResult(events)).toMatchObject({ outcome: "instructions" });
    expect(await toolResult(events)).toMatchObject({ outcome: "ok" });
    await events.idle();
    expect(await readFile(path.join(root, target), "utf8")).toBe("revised");
  });

  it("revoking the Runner disconnects the CLI and clears its token", async () => {
    const runnerId = await online();
    const revoked = await h.api("alice", "DELETE", `/runners/${runnerId}`);
    expect(revoked.status).toBeLessThan(300);

    expect(await exited).toBe(1);
    const config = JSON.parse(
      await readFile(path.join(home, ".prism-runner", "config.json"), "utf8"),
    );
    expect(config.token).toBeUndefined();
  });

  it("caches supporting files for an installed skill on the chosen Runner", async () => {
    const runner = await online();
    const commit = "b".repeat(40);
    await h.db.query(
      `insert into skills (id, user_id, name, description, source, content_hash, files)
       values ('test-skill', 'alice', 'notes', 'Take notes', $1, $2, $3)`,
      [
        { repository: "example/notes", directory: "", ref: null, commit },
        "c".repeat(64),
        {
          "SKILL.md": Buffer.from("Notes instructions").toString("base64"),
          "scripts/notes.sh": Buffer.from("printf 'notes'\n").toString("base64"),
        },
      ],
    );
    const { id, events } = await session();
    h.model.script(
      callsTool("load", "load_skill", { name: "notes", runner }),
      says("Loaded."),
    );
    await send(id, "Use the notes skill.");
    const directory = path.join(home, ".prism-runner", "skills", `notes@${commit}`);
    expect(await toolResult(events)).toMatchObject({
      outcome: "ok",
      text: expect.stringContaining(directory),
    });
    expect(await readFile(path.join(directory, "scripts", "notes.sh"), "utf8")).toBe(
      "printf 'notes'\n",
    );
    await events.idle();
  });
});
