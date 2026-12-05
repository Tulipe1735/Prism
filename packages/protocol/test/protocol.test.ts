import { describe, expect, it } from "vitest";
import { RunnerFrame, ServerFrame, SessionEvent } from "../src/index.ts";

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
