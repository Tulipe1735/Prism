import { describe, expect, it } from "vitest";
import {
  InstallSkillsRequest,
  RunnerFrame,
  ServerFrame,
  SessionEvent,
} from "../src/index.ts";

describe("ServerFrame", () => {
  it("accepts a command call", () => {
    const frame = ServerFrame.parse({
      type: "call",
      id: "c1",
      call: { tool: "run_command", args: { command: "git log -5", cwd: "prism" } },
    });
    expect(frame.type).toBe("call");
  });

  it("rejects an unknown tool", () => {
    const parsed = ServerFrame.safeParse({
      type: "call",
      id: "c1",
      call: { tool: "delete_disk", args: {} },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an edit with empty oldText", () => {
    const parsed = ServerFrame.safeParse({
      type: "call",
      id: "c1",
      call: { tool: "edit_file", args: { path: "a.ts", oldText: "", newText: "x" } },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an approval mode the Server does not own", () => {
    const parsed = ServerFrame.safeParse({
      type: "set_approval_mode",
      mode: "full-access",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("CLI-Anything report", () => {
  const available = {
    status: "available",
    text: "example",
    sha256: "a".repeat(64),
  };
  const cli = {
    name: "cli-anything-demo",
    path: "/home/me/bin/cli-anything-demo",
    skill: available,
  };
  const report = (clis: unknown[]) =>
    RunnerFrame.safeParse({ type: "cli_anything", clis });

  it("accepts empty reports and both skill states", () => {
    expect(report([]).success).toBe(true);
    expect(
      report([
        { ...cli, skill: { ...available, text: "é".repeat(32_768) } },
        {
          name: "cli-anything-draw",
          path: String.raw`C:\Python\Scripts\cli-anything-draw.exe`,
          skill: { status: "missing", reason: "skill-not-found" },
        },
      ]).success,
    ).toBe(true);
  });

  it.each([
    { ...cli, name: "cli-anything-;echo" },
    { ...cli, name: `cli-anything-${"a".repeat(116)}` },
    { ...cli, path: "./bin/cli-anything-demo" },
    { ...cli, path: "/tmp/cli-anything-demo\n" },
    { ...cli, path: `/${"é".repeat(2048)}` },
    { ...cli, skill: { ...available, sha256: "invalid" } },
    { ...cli, skill: { ...available, text: "" } },
    { ...cli, skill: { ...available, text: "é".repeat(32_769) } },
    { ...cli, skill: { status: "missing", reason: "unknown" } },
    {
      ...cli,
      skill: { status: "missing", reason: "skill-not-found", text: "ignored?" },
    },
  ])("rejects an invalid field", (entry) => {
    expect(report([entry]).success).toBe(false);
  });

  it("rejects duplicate names and caps the entry count and total UTF-8 bytes", () => {
    const entries = Array.from({ length: 33 }, (_, index) => ({
      ...cli,
      name: `cli-anything-demo-${index}`,
    }));
    expect(report(entries.slice(0, 32)).success).toBe(true);
    expect(report(entries).success).toBe(false);
    expect(report([cli, cli]).success).toBe(false);
    const large = entries.slice(0, 4).map((entry) => ({
      ...entry,
      skill: { ...available, text: "é".repeat(32_768) },
    }));
    expect(report(large.slice(0, 3)).success).toBe(true);
    expect(report(large).success).toBe(false);
  });

  it("keeps Runner sources out of archive install requests", () => {
    expect(
      InstallSkillsRequest.safeParse({
        source: {
          type: "runner",
          runnerId: "r1",
          cliName: cli.name,
          sha256: available.sha256,
        },
        directories: [""],
      }).success,
    ).toBe(false);
  });
});

describe("RunnerFrame", () => {
  it("accepts hello with a scope", () => {
    const frame = RunnerFrame.parse({
      type: "hello",
      version: "0.1.0",
      scope: {
        root: "/home/me/work",
        level: "root-write",
        writableDirs: ["/home/me/work", "/tmp"],
        sandbox: { status: "active", kind: "landlock" },
      },
    });
    expect(frame.type).toBe("hello");
  });

  it("rejects a result with an unknown outcome", () => {
    const parsed = RunnerFrame.safeParse({
      type: "result",
      id: "c1",
      result: { outcome: "maybe" },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a result missing its outcome fields", () => {
    const parsed = RunnerFrame.safeParse({
      type: "result",
      id: "c1",
      result: { outcome: "denied" },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("SessionEvent", () => {
  it("accepts an approval request that names its Runner", () => {
    const event = SessionEvent.parse({
      type: "approval_requested",
      approval: {
        toolCallId: "c1",
        runnerId: "r1",
        runnerName: "laptop-wsl",
        call: { tool: "run_command", args: { command: "rm -r build" } },
        reason: "recursive delete",
      },
    });
    expect(event.type).toBe("approval_requested");
  });

  it("rejects an approval request without a Runner", () => {
    const parsed = SessionEvent.safeParse({
      type: "approval_requested",
      approval: {
        toolCallId: "c1",
        call: { tool: "run_command", args: { command: "ls" } },
        reason: "ask mode",
      },
    });
    expect(parsed.success).toBe(false);
  });
});
