/**
 * The real Runner CLI against the real Server: device binding, ask and auto
 * approval, a denied write, and revocation. The Server uses real accounts and a scripted model.
 */
import type {
  PendingApproval,
  PermissionLevel,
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
const MCP_FIXTURE = fileURLToPath(new URL("./fixtures/stdio-mcp.mjs", import.meta.url));
const MCP_CONFIG = JSON.stringify({
  mcpServers: {
    fixture: {
      command: process.execPath,
      args: [MCP_FIXTURE],
      env: { PRISM_MCP_TEST_LABEL: "workspace" },
    },
    broken: { command: "prism-test-command-that-does-not-exist" },
  },
});
const WAIT_MS = 10_000;

let h: Harness;
let home: string;
let root: string;
let cli: ChildProcess | undefined;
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
      env: { ...process.env, CGO_ENABLED: "0" },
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
  });

  async function online(
    level: PermissionLevel = "root-write",
    mcpConfig?: string,
    extraPath?: string,
  ): Promise<RunnerId> {
    if (mcpConfig !== undefined) {
      const configDir = path.join(home, ".prism-runner");
      await mkdir(configDir);
      await writeFile(path.join(configDir, "mcp.json"), mcpConfig);
    }
    output = "";
    cli = spawn(binary, ["connect", "--server", h.url, "--name", "e2e-runner"], {
      env: {
        ...process.env,
        HOME: home,
        LC_ALL: "C",
        PATH: extraPath
          ? [extraPath, process.env.PATH].join(path.delimiter)
          : process.env.PATH,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    cli.stdout!.on("data", (chunk) => (output += String(chunk)));
    cli.stderr!.on("data", (chunk) => (output += String(chunk)));
    const child = cli;
    exited = new Promise((resolve) => child.once("exit", resolve));
    cli.stdin!.end(`${root}\n${level}\n`);

    const userCode = await until(
      "the device code",
      async () => /enter the code (\S+)/.exec(output)?.[1],
    );
    const approved = await h.api("alice", "POST", "/device/approve", { userCode });
    expect(approved.status).toBe(200);
    const runner = await until("the Runner to come online", async () =>
      (await runners()).find((r) => r.name === "e2e-runner" && r.online),
    );
    expect(runner.scope).toMatchObject({ root, level });
    return runner.id;
  }

  afterEach(async () => {
    if (cli) {
      if (cli.exitCode === null) cli.kill();
      await exited;
      cli = undefined;
    }
    await h.close();
    await rm(home, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  });

  async function session(
    user = "alice",
  ): Promise<{ id: SessionId; events: EventStream }> {
    const id = await h.createSession(user);
    return { id, events: await h.events(user, id) };
  }

  async function send(id: SessionId, text: string, user = "alice"): Promise<void> {
    const response = await h.api(user, "POST", `/sessions/${id}/messages`, { text });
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

  it("discovers a CLI without running it, imports its skill, and requests pip approval", async () => {
    const venv = path.join(root, ".venv");
    const bin = path.join(venv, "bin");
    const packages = path.join(venv, "lib", "python3.11", "site-packages");
    const metadata = path.join(packages, "cli_anything_demo-1.0.dist-info");
    const skillDir = path.join(packages, "cli_anything", "demo", "skills");
    const cliName = "cli-anything-demo";
    const command = path.join(bin, cliName);
    const marker = path.join(root, "cli-marker.txt");
    const skill =
      "---\nname: cli-anything-demo\ndescription: Demo workflow\n---\n\nRun cli-anything-demo to verify the fixture.\n";
    for (const directory of [bin, metadata, skillDir])
      await mkdir(directory, { recursive: true });
    await writeFile(
      command,
      `#!/bin/sh\nprintf ran > "${marker}"\nprintf 'demo output\\n'\n`,
      {
        mode: 0o755,
      },
    );
    await writeFile(
      path.join(metadata, "entry_points.txt"),
      `[console_scripts]\n${cliName} = cli_anything.demo.demo_cli:main\n`,
    );
    await writeFile(
      path.join(metadata, "RECORD"),
      `../../../bin/${cliName},,\ncli_anything/demo/skills/SKILL.md,,\n`,
    );
    await writeFile(path.join(skillDir, "SKILL.md"), skill);

    const runnerId = await online("root-write", undefined, bin);
    const found = await until("the CLI-Anything report", async () =>
      (await runners())
        .find(({ id }) => id === runnerId)
        ?.clis.find(({ name }) => name === cliName),
    );
    expect(found).toEqual({
      name: cliName,
      path: command,
      skill: { status: "available" },
      imported: false,
    });
    await expect(readFile(marker, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(
      (
        await h.api(
          "alice",
          "POST",
          `/runners/${runnerId}/cli-anything/${cliName}/import`,
        )
      ).status,
    ).toBe(201);
    const mode = await h.api("alice", "PATCH", `/runners/${runnerId}`, {
      approvalMode: "auto",
    });
    expect(mode.status).toBe(200);
    expect(mode.body.clis).toEqual([
      expect.objectContaining({ name: cliName, imported: true }),
    ]);

    const { id, events } = await session();
    h.model.script(
      callsTool("load", "load_skill", { name: cliName }),
      callsTool("demo", "run_command", { runner: runnerId, command: cliName }),
      callsTool("install", "run_command", {
        runner: runnerId,
        command: "pip install fixture-package",
      }),
      says("Verified the demo CLI."),
    );
    await send(id, "Load the CLI skill and verify the demo.");
    expect(await toolResult(events)).toEqual({ outcome: "ok", text: skill });
    expect(h.model.requests[0]?.messages[0]?.content).toContain(
      `"name":"${cliName}","imported":true`,
    );
    expect(await toolResult(events)).toMatchObject({
      outcome: "ok",
      text: "demo output\n",
      exitCode: 0,
    });
    expect(await readFile(marker, "utf8")).toBe("ran");
    expect(await approve(id, events, false)).toMatchObject({
      runnerId,
      reason: expect.stringMatching(/install|removal/i),
      call: { tool: "run_command", args: { command: "pip install fixture-package" } },
    });
    expect(await toolResult(events)).toEqual({ outcome: "refused" });
    await events.idle();
  });

  it.skipIf(process.platform !== "linux")(
    "reports Landlock and returns the OS denial after approval",
    async ({ skip }) => {
      const runner = await online();
      const view = (await runners()).find(({ id }) => id === runner)!;
      if (view.sandbox?.status === "unavailable") {
        expect(view.sandbox.reason).toBeTruthy();
        skip(view.sandbox.reason);
      }
      expect(view.sandbox).toMatchObject({ status: "active", kind: "landlock" });
      expect(view.scope?.writableDirs).toEqual(expect.arrayContaining([root, "/tmp"]));
      expect((await h.api("bob", "GET", "/runners")).body).toEqual([]);

      // The test fixtures live under /tmp, which Landlock intentionally allows.
      const outside = await mkdtemp("/dev/shm/prism-e2e-outside-");
      try {
        const target = path.join(outside, "denied.txt");
        const { id, events } = await session();
        h.model.script(
          callsTool("outside", "run_command", {
            runner,
            command: `printf x > "${target}"`,
          }),
          says("The operating system denied the write."),
        );
        await send(id, "Try writing outside the Runner's allowed directories.");
        expect((await approve(id, events, true)).toolCallId).toBe("outside");
        expect(await toolResult(events)).toMatchObject({
          outcome: "ok",
          exitCode: 1,
          text: expect.stringContaining("Permission denied"),
        });
        await events.idle();
        expect(h.model.requests[0]?.messages[0]?.content).toContain(
          "command write sandbox: active (landlock)",
        );
        expect(h.model.requests[1]?.messages.at(-1)).toMatchObject({
          role: "tool",
          content: expect.stringMatching(/Permission denied[\s\S]*\[exit code 1\]/),
        });
        expect(existsSync(target)).toBe(false);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    },
  );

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
       values ('test-skill', $1, 'notes', 'Take notes', $2, $3, $4)`,
      [
        h.user("alice").id,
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

  async function mcpReport(
    runnerId: RunnerId,
  ): Promise<NonNullable<RunnerView["mcp"]>> {
    return until(
      "the MCP report",
      async () =>
        (await runners()).find((runner) => runner.id === runnerId)?.mcp ?? undefined,
    );
  }

  it("discovers local tools and enforces ask and auto approval on the Runner", async () => {
    const runner = await online("root-write", MCP_CONFIG);
    expect(await mcpReport(runner)).toEqual({
      servers: [
        { name: "broken", status: "failed", error: expect.any(String), toolCount: 0 },
        { name: "fixture", status: "ready", toolCount: 4 },
      ],
    });
    const target = { runner, connection: "fixture" };
    const args = { nested: { labels: ["hi", true, null] } };
    const { id, events } = await session();
    h.model.script(
      callsTool("list", "mcp_list_tools", target),
      callsTool("ask", "mcp_call", { ...target, name: "inspect", arguments: args }),
      says("Read from the fixture."),
    );
    await send(id, "Read from the Runner MCP fixture.");
    const listed = await toolResult(events);
    expect(listed).toMatchObject({ outcome: "ok" });
    if (listed.outcome !== "ok") throw new Error("MCP discovery failed.");
    expect(JSON.parse(listed.text)).toEqual([
      expect.objectContaining({
        name: "inspect",
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
      }),
      expect.objectContaining({ name: "wait" }),
      expect.objectContaining({ name: "mutate" }),
      expect.objectContaining({ name: "exit" }),
    ]);
    const request = h.model.requests[0]!;
    expect(request.messages[0]?.content).toContain(
      '"tools":["inspect","wait","mutate","exit"]',
    );
    const mcpTool = request.tools.find(({ name }) => name === "mcp_call")!;
    expect(mcpTool.parameters).toMatchObject({
      type: "object",
      required: ["connection", "name"],
    });
    expect(mcpTool.parameters).not.toHaveProperty("anyOf");
    expect(await approve(id, events, true)).toMatchObject({
      runnerId: runner,
      runnerName: "e2e-runner",
      call: {
        tool: "mcp_call",
        args: { server: "fixture", name: "inspect", arguments: args },
      },
    });
    expect(await toolResult(events)).toMatchObject({
      outcome: "ok",
      mcp: {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify({ cwd: root, label: "workspace", args }),
          },
          { type: "image", text: "[MCP image: image/png, 2 bytes]" },
          { type: "resource_link", text: "[MCP resource link: file:///notes.txt]" },
        ],
      },
    });
    await events.idle();

    expect(
      (await h.api("alice", "PATCH", `/runners/${runner}`, { approvalMode: "auto" }))
        .status,
    ).toBe(200);
    h.model.script(
      callsTool("auto", "mcp_call", { ...target, name: "inspect" }),
      callsTool("refused", "mcp_call", { ...target, name: "mutate" }),
      callsTool("accepted", "mcp_call", { ...target, name: "mutate" }),
      says("Finished."),
    );
    await send(id, "Try the read-only and modifying tools.");
    expect(await toolResult(events)).toMatchObject({ outcome: "ok" });
    expect(await approve(id, events, false)).toMatchObject({ toolCallId: "refused" });
    expect(await toolResult(events)).toEqual({ outcome: "refused" });
    expect(existsSync(path.join(root, "mutated"))).toBe(false);
    await approve(id, events, true);
    expect(await toolResult(events)).toEqual({
      outcome: "error",
      message: "test tool error",
      mcp: { isError: true, content: [{ type: "text", text: "test tool error" }] },
    });
    await events.idle();
  });

  it("cancels and times out MCP calls, then reports when a server exits", async () => {
    const runner = await online("full-access", MCP_CONFIG);
    await mcpReport(runner);
    const target = { runner, connection: "fixture" };
    const { id, events } = await session();
    h.model.script(
      callsTool("cancel", "mcp_call", {
        ...target,
        name: "wait",
        arguments: { marker: "cancel" },
      }),
    );
    await send(id, "Call the wait tool.");
    await until(
      "the MCP tool start",
      async () => existsSync(path.join(root, "started-cancel")) || undefined,
    );
    expect((await h.api("alice", "POST", `/sessions/${id}/cancel`)).status).toBe(204);
    expect(await toolResult(events)).toEqual({ outcome: "cancelled", text: "" });
    await events.idle();
    await until(
      "MCP cancellation notification",
      async () => existsSync(path.join(root, "cancelled-cancel")) || undefined,
    );

    h.model.script(
      callsTool("timeout", "mcp_call", {
        ...target,
        name: "wait",
        arguments: { marker: "timeout" },
        timeoutMs: 200,
      }),
      callsTool("exit", "mcp_call", { ...target, name: "exit" }),
      says("The process exited."),
    );
    await send(id, "Time out and then stop the MCP process.");
    expect(await toolResult(events)).toEqual({ outcome: "timeout", text: "" });
    expect(await toolResult(events)).toMatchObject({ outcome: "error" });
    await events.idle();
    await until(
      "MCP timeout notification",
      async () => existsSync(path.join(root, "cancelled-timeout")) || undefined,
    );
    const stopped = await until("the MCP process failure report", async () =>
      (await runners()).find(
        (r) =>
          r.online &&
          r.mcp?.servers.some((s) => s.name === "fixture" && s.status === "failed"),
      ),
    );
    expect(stopped.mcp?.servers[1]).toMatchObject({
      name: "fixture",
      status: "failed",
      toolCount: 0,
    });
    h.model.script(
      callsTool("after-exit", "mcp_list_tools", target),
      says("Unavailable."),
    );
    await send(id, "Discover the tools again.");
    expect(await toolResult(events)).toMatchObject({
      outcome: "error",
      message: expect.stringContaining("disconnected"),
    });
    await events.idle();
  });

  it("refuses read-only calls and scopes discovery and calls to the requested account and Runner", async () => {
    const runner = await online("read-only", MCP_CONFIG);
    await mcpReport(runner);
    const target = { runner, connection: "fixture" };
    const { id, events } = await session();
    h.model.script(
      callsTool("denied", "mcp_call", { ...target, name: "inspect" }),
      callsTool("missing", "mcp_list_tools", {
        ...target,
        connection: "fce98c4e-bc55-4576-9ea4-0a10e673892f",
      }),
      callsTool("broken", "mcp_call", {
        ...target,
        connection: "broken",
        name: "inspect",
      }),
      says("Done."),
    );
    await send(id, "Try these local servers.");
    expect(await toolResult(events)).toMatchObject({
      outcome: "denied",
      reason: expect.stringContaining("read-only"),
    });
    expect(await toolResult(events)).toMatchObject({
      outcome: "error",
      message: expect.stringContaining("Unknown MCP server"),
    });
    expect(await toolResult(events)).toMatchObject({
      outcome: "error",
      message: expect.stringContaining('MCP server "broken" failed'),
    });
    await events.idle();

    await h.setModel("bob");
    expect((await h.api("bob", "GET", "/runners")).body).toEqual([]);
    const bob = await session("bob");
    h.model.script(
      callsTool("foreign-list", "mcp_list_tools", target),
      callsTool("foreign-call", "mcp_call", { ...target, name: "inspect" }),
      says("Unavailable."),
    );
    await send(bob.id, "Try the other account's MCP server.", "bob");
    expect(await toolResult(bob.events)).toMatchObject({ outcome: "unavailable" });
    expect(await toolResult(bob.events)).toMatchObject({ outcome: "unavailable" });
    await bob.events.idle();

    cli!.kill();
    await exited;
    await until("the Runner to go offline", async () =>
      (await runners()).find((r) => r.id === runner && !r.online),
    );
    expect((await runners())[0]?.mcp).toBeNull();
    h.model.script(
      callsTool("offline", "mcp_call", { ...target, name: "inspect" }),
      says("Offline."),
    );
    await send(id, "Use the offline Runner.");
    expect(await toolResult(events)).toMatchObject({
      outcome: "unavailable",
      message: expect.stringContaining("offline"),
    });
    await events.idle();
  });

  it("exposes only the tools mcp.json lists, even with full access", async () => {
    const fixture = { command: process.execPath, args: [MCP_FIXTURE] };
    const runner = await online(
      "full-access",
      JSON.stringify({
        mcpServers: {
          fixture: { ...fixture, tools: ["inspect", "exit"] },
          typo: { ...fixture, tools: ["inspect", "insepct"] },
        },
      }),
    );
    expect(await mcpReport(runner)).toEqual({
      servers: [
        { name: "fixture", status: "ready", toolCount: 2 },
        {
          name: "typo",
          status: "failed",
          error: expect.stringContaining('"insepct"'),
          toolCount: 0,
        },
      ],
    });
    const target = { runner, connection: "fixture" };
    const { id, events } = await session();
    h.model.script(
      callsTool("list", "mcp_list_tools", target),
      callsTool("excluded", "mcp_call", { ...target, name: "mutate" }),
      says("Done."),
    );
    await send(id, "Try a tool the Runner does not expose.");
    const listed = await toolResult(events);
    if (listed.outcome !== "ok") throw new Error("MCP discovery failed.");
    expect(JSON.parse(listed.text).map(({ name }: { name: string }) => name)).toEqual([
      "inspect",
      "exit",
    ]);
    expect(await toolResult(events)).toMatchObject({
      outcome: "error",
      message: expect.stringContaining('no tool "mutate"'),
    });
    expect(existsSync(path.join(root, "mutated"))).toBe(false);
    await events.idle();
  });

  it("stays online and reports invalid MCP configuration", async () => {
    const runner = await online("root-write", "{ invalid");
    const report = await mcpReport(runner);
    expect(report).toEqual({ servers: [], error: expect.stringContaining("mcp.json") });
    expect((await runners())[0]?.online).toBe(true);
  });
});
