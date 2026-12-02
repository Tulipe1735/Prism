import type { ReactElement } from "react";
import {
  type ModelToolCall,
  PendingApproval,
  type RunnerId,
  ToolCallId,
  type ToolResult,
} from "@prism/protocol";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "../components/approval-card.tsx";
import { ToolCallView } from "../components/tool-call.tsx";

/** The text a reader sees: markup and React's text separators removed. */
function visibleText(element: ReactElement): string {
  return renderToString(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const runnerNames = new Map([["r1", "WSL 开发机"]]);

function command(args: Record<string, unknown>): ModelToolCall {
  return {
    id: ToolCallId.parse("call-1"),
    name: "run_command",
    arguments: JSON.stringify(args),
  };
}

function done(result: ToolResult) {
  return { phase: "done" as const, result, runnerId: "r1" as RunnerId };
}

function approval(input: unknown): PendingApproval {
  return PendingApproval.parse(input);
}

describe("ApprovalCard", () => {
  const card = (pending: PendingApproval) =>
    visibleText(
      <ApprovalCard approval={pending} busy={false} error={null} onAnswer={() => {}} />,
    );

  it("shows the Runner, the cwd, the command and the reason", () => {
    const text = card(
      approval({
        toolCallId: "call-1",
        runnerId: "r1",
        runnerName: "WSL 开发机",
        call: { tool: "run_command", args: { command: "rm -r build", cwd: "prism" } },
        reason: "递归删除",
      }),
    );

    expect(text).toContain("WSL 开发机");
    expect(text).toContain("prism");
    expect(text).toContain("rm -r build");
    expect(text).toContain("递归删除");
    expect(text).toContain("批准");
    expect(text).toContain("拒绝");
  });

  it("names the root directory when the command has no cwd", () => {
    const text = card(
      approval({
        toolCallId: "call-1",
        runnerId: "r1",
        runnerName: "wsl",
        call: { tool: "run_command", args: { command: "ls" } },
        reason: "每条命令都需要审批",
      }),
    );

    expect(text).toContain("根目录");
  });

  it("shows the path of a file call", () => {
    const text = card(
      approval({
        toolCallId: "call-1",
        runnerId: "r1",
        runnerName: "wsl",
        call: { tool: "write_file", args: { path: "notes/todo.md", content: "x" } },
        reason: "写入需要审批",
      }),
    );

    expect(text).toContain("写入 notes/todo.md");
    expect(text).not.toContain("根目录");
  });
});

describe("ToolCallView", () => {
  const view = (
    call: ModelToolCall,
    phase: Parameters<typeof ToolCallView>[0]["phase"],
  ) =>
    visibleText(<ToolCallView call={call} phase={phase} runnerNames={runnerNames} />);
  const gitLog = command({ runner: "r1", command: "git log -5", cwd: "prism" });

  it("shows the command, its Runner and cwd, and live output while running", () => {
    const text = view(gitLog, {
      phase: "running",
      output: [
        { stream: "stdout", text: "abc123 init" },
        { stream: "stderr", text: "warning: x" },
      ],
    });

    expect(text).toContain("git log -5");
    expect(text).toContain("WSL 开发机");
    expect(text).toContain("prism");
    expect(text).toContain("运行中");
    expect(text).toContain("abc123 init");
    expect(text).toContain("warning: x");
  });

  it("marks a call waiting on approval", () => {
    const text = view(gitLog, {
      phase: "awaiting_approval",
      approval: approval({
        toolCallId: "call-1",
        runnerId: "r1",
        runnerName: "wsl",
        call: { tool: "run_command", args: { command: "git log -5" } },
        reason: "x",
      }),
    });

    expect(text).toContain("等待审批");
  });

  it("shows the exit code and output once the command finishes", () => {
    expect(
      view(gitLog, done({ outcome: "ok", text: "abc123 init\n", exitCode: 0 })),
    ).toContain("退出码 0");
    const failed = view(
      gitLog,
      done({ outcome: "ok", text: "fatal: no repo\n", exitCode: 128 }),
    );
    expect(failed).toContain("退出码 128");
    expect(failed).toContain("fatal: no repo");
  });

  it.each<[ToolResult, string[]]>([
    [{ outcome: "refused" }, ["已拒绝"]],
    [
      { outcome: "denied", reason: "只读档位不能运行命令" },
      ["超出权限范围", "只读档位不能运行命令"],
    ],
    [
      { outcome: "unavailable", message: "Runner wsl 离线" },
      ["Runner 不可用", "Runner wsl 离线"],
    ],
    [{ outcome: "timeout", text: "partial output" }, ["已超时", "partial output"]],
    [{ outcome: "cancelled", text: "stopped here" }, ["已取消", "stopped here"]],
    [{ outcome: "error", message: "spawn bash ENOENT" }, ["出错", "spawn bash ENOENT"]],
  ])("shows the %o outcome plainly", (result, expected) => {
    const text = view(gitLog, done(result));

    for (const fragment of expected) expect(text).toContain(fragment);
  });

  it("marks a call the stopped run never finished", () => {
    expect(view(gitLog, { phase: "interrupted", output: [] })).toContain("未完成");
  });

  it("shows a file call by its verb and path", () => {
    const read: ModelToolCall = {
      id: ToolCallId.parse("call-2"),
      name: "read_file",
      arguments: JSON.stringify({ runner: "r1", path: "README.md" }),
    };

    const text = view(read, done({ outcome: "ok", text: "# Prism" }));

    expect(text).toContain("读取 README.md");
    expect(text).toContain("完成");
    expect(text).toContain("# Prism");
  });

  it("still renders a call whose arguments are not valid JSON", () => {
    const broken: ModelToolCall = {
      id: ToolCallId.parse("call-3"),
      name: "run_command",
      arguments: '{"command": "ls',
    };

    expect(view(broken, { phase: "running", output: [] })).toContain("run_command");
  });
});
