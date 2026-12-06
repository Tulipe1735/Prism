import type { ReactElement } from "react";
import type { ApiClient } from "../lib/api.ts";
import {
  type ModelToolCall,
  PendingApproval,
  type RunnerId,
  RunnerView,
  ToolCallId,
  type ToolResult,
} from "@prism/protocol";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { accountError } from "../components/account-forms.tsx";
import { ApprovalCard } from "../components/approval-card.tsx";
import { RunnersPanel } from "../components/runners-panel.tsx";
import { SessionList } from "../components/session-list.tsx";
import { ToolCallView } from "../components/tool-call.tsx";
import { ApiRequestError } from "../lib/api.ts";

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

  it("shows the local MCP server, tool and arguments", () => {
    const text = card(
      approval({
        toolCallId: "call-1",
        runnerId: "r1",
        runnerName: "WSL 开发机",
        call: {
          tool: "mcp_call",
          args: { server: "notes", name: "append", arguments: { page: "jyy" } },
        },
        reason: "MCP 调用需要审批",
      }),
    );

    expect(text).toContain("notes · append");
    expect(text).toContain('"page": "jyy"');
    expect(text).toContain("WSL 开发机");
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

  it("folds a call into one line that opens to its output", () => {
    const html = renderToString(
      <ToolCallView
        call={gitLog}
        phase={done({ outcome: "ok", text: "abc123 init\n", exitCode: 0 })}
        runnerNames={runnerNames}
      />,
    );
    const summary = /<summary[^>]*>(.*?)<\/summary>/s.exec(html)?.[1] ?? "";

    expect(html).toMatch(/^<details(?![^>]*\sopen)/);
    expect(summary).toContain("git log -5");
    expect(summary).not.toContain("abc123 init");
  });

  it("names a failed call on its folded line", () => {
    const html = renderToString(
      <ToolCallView
        call={gitLog}
        phase={done({ outcome: "ok", text: "fatal\n", exitCode: 128 })}
        runnerNames={runnerNames}
      />,
    );

    expect(/<summary[^>]*>(.*?)<\/summary>/s.exec(html)?.[1]).toContain("退出码 128");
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

  it("shows a local MCP call by its server, tool and Runner", () => {
    const local: ModelToolCall = {
      id: ToolCallId.parse("call-4"),
      name: "mcp_call",
      arguments: JSON.stringify({
        runner: "r1",
        connection: "notes",
        name: "search",
        arguments: { query: "jyy" },
      }),
    };

    const text = view(local, done({ outcome: "ok", text: "3 pages" }));

    expect(text).toContain("notes · search");
    expect(text).toContain('"query": "jyy"');
    expect(text).toContain("WSL 开发机");
    expect(text).toContain("3 pages");
  });

  it("shows a remote MCP call by its raw name and arguments", () => {
    const remote: ModelToolCall = {
      id: ToolCallId.parse("call-5"),
      name: "mcp_call",
      arguments: JSON.stringify({
        connection: "6f1c2a3e-1b2c-4d5e-8f90-0a1b2c3d4e5f",
        name: "notion-search",
      }),
    };

    const text = view(remote, { phase: "running", output: [] });

    expect(text).toContain("mcp_call");
    expect(text).toContain("notion-search");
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

describe("RunnersPanel", () => {
  const runner = (mcp: RunnerView["mcp"]): RunnerView =>
    RunnerView.parse({
      id: "r1",
      name: "WSL 开发机",
      environment: "wsl",
      shell: "bash",
      online: true,
      scope: { root: "/home/me/work", level: "root-write" },
      approvalMode: "ask",
      mcp,
      clis: [],
    });
  const panel = (view: RunnerView) =>
    visibleText(
      <RunnersPanel
        api={{} as ApiClient}
        runners={[view]}
        error={null}
        serverUrl="https://prism.example"
        onUpdated={() => {}}
        onRevoked={() => {}}
        onSkillImported={async () => {}}
      />,
    );

  it("says where commands are sandboxed when adding a Runner", () => {
    const text = panel(runner(null));

    expect(text).toContain("「根目录内可写」档位限制命令能写入的位置");
    expect(text).toContain("Windows 上没有命令沙箱");
  });

  it("lists local MCP servers with tool counts and shows failures", () => {
    const text = panel(
      runner({
        servers: [
          { name: "notes", status: "ready", toolCount: 3 },
          { name: "py-tools", status: "failed", toolCount: 0, error: "exit status 1" },
        ],
      }),
    );

    expect(text).toContain("notes 3 个工具");
    expect(text).toContain("py-tools 连接失败");
    expect(text).toContain("exit status 1");
  });

  it("shows an active sandbox and the directories it lets commands write", () => {
    const text = panel(
      RunnerView.parse({
        ...runner(null),
        scope: {
          root: "/home/me/work",
          level: "root-write",
          writableDirs: ["/home/me/work", "/tmp", "/home/me/.cache"],
        },
        sandbox: { status: "active", kind: "landlock" },
      }),
    );

    expect(text).toContain("命令写入受限 · Landlock");
    expect(text).toContain("/tmp /home/me/.cache");
  });

  it("says why commands run without a sandbox", () => {
    const text = panel(
      RunnerView.parse({
        ...runner(null),
        sandbox: { status: "unavailable", reason: "Landlock ABI 1 is available" },
      }),
    );

    expect(text).toContain("命令无沙箱：Landlock ABI 1 is available");
  });

  it("shows an invalid mcp.json", () => {
    expect(panel(runner({ servers: [], error: "unexpected end of JSON" }))).toContain(
      "mcp.json：unexpected end of JSON",
    );
  });

  it("shows CLI commands, importable and imported skills, and unavailable skill reasons", () => {
    const text = panel({
      ...runner(null),
      clis: [
        {
          name: "cli-anything-libreoffice",
          path: "/home/me/.venv/bin/cli-anything-libreoffice",
          skill: { status: "available" },
          imported: false,
        },
        {
          name: "cli-anything-gimp",
          path: "/home/me/.venv/bin/cli-anything-gimp",
          skill: { status: "available" },
          imported: true,
        },
        {
          name: "cli-anything-blender",
          path: "/home/me/.venv/bin/cli-anything-blender",
          skill: { status: "missing", reason: "skill-too-large" },
          imported: false,
        },
      ],
    });

    expect(text).toContain("CLI-Anything");
    expect(text).toContain("cli-anything-libreoffice 导入 skill");
    expect(text).toContain("cli-anything-gimp Skill 已导入");
    expect(text).toContain("cli-anything-blender");
    expect(text).toContain("SKILL.md 超过 64 KB");
    expect(text.match(/导入 skill/g)).toHaveLength(1);
  });

  it("omits the CLI section for a Runner with no discovered commands", () => {
    expect(panel(runner(null))).not.toContain("CLI-Anything");
  });
});

describe("account pages", () => {
  const failure = (status: number, code: string) =>
    new ApiRequestError(status, code, "server message");

  it("explains the account errors a user can act on", () => {
    expect(accountError(failure(401, "invalid_credentials"), null)).toBe(
      "邮箱或密码不正确。",
    );
    expect(accountError(failure(429, "rate_limited"), null)).toContain("15 分钟");
    expect(accountError(failure(404, "not_found"), "invite")).toContain("邀请链接无效");
    expect(accountError(failure(404, "not_found"), "reset")).toContain("重置链接无效");
    expect(accountError(failure(409, "account_exists"), "invite")).toContain(
      "直接登录",
    );
  });

  it("shows any other failure as the Server reported it", () => {
    expect(accountError(failure(500, "internal"), null)).toBe("server message");
  });
});

describe("SessionList", () => {
  it("shows the signed-in account next to signing out", () => {
    const html = renderToString(
      <SessionList
        sessions={[]}
        error={null}
        activeId={null}
        onSelect={() => {}}
        onNew={() => {}}
        onSettings={() => {}}
        email="me@prism.test"
        onSignOut={() => {}}
      />,
    );

    expect(html).toContain("me@prism.test");
    expect(html).toContain('aria-label="退出登录"');
  });
});
