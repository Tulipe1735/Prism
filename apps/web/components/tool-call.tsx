import type { ModelToolCall, ToolName } from "@prism/protocol";
import type { LucideIcon } from "lucide-react";
import type { OutputChunk, ToolCallPhase } from "../lib/session-state.ts";
import { McpCallArgs, ToolCall } from "@prism/protocol";
import {
  FilePen,
  FilePlus,
  FileText,
  Folder,
  LoaderCircle,
  Plug,
  Server,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { z } from "zod";
import { outcomeLabel, ROOT_DIRECTORY, type Tone, toneClass } from "../lib/labels.ts";

const toolIcon: Record<ToolName, LucideIcon> = {
  run_command: Terminal,
  read_file: FileText,
  write_file: FilePlus,
  edit_file: FilePen,
  mcp_call: Plug,
};

const fileVerb: Record<Exclude<ToolName, "run_command" | "mcp_call">, string> = {
  read_file: "读取",
  write_file: "写入",
  edit_file: "编辑",
};

/** What the call does: the command, the MCP tool and its arguments, or the verb and the path. */
export function CallTarget({ call }: { call: ToolCall }) {
  if (call.tool === "run_command") {
    return (
      <code className="font-mono break-all whitespace-pre-wrap">
        {call.args.command}
      </code>
    );
  }
  if (call.tool === "mcp_call") {
    const args = JSON.stringify(call.args.arguments, null, 2);
    return (
      <>
        <code className="font-mono break-all">
          {call.args.server} · {call.args.name}
        </code>
        {args !== "{}" && (
          <pre className="mt-1 max-h-40 overflow-y-auto rounded-md bg-surface px-2 py-1 font-mono text-xs break-all whitespace-pre-wrap">
            {args}
          </pre>
        )}
      </>
    );
  }
  return (
    <span className="break-all">
      {fileVerb[call.tool]} <code className="font-mono">{call.args.path}</code>
    </span>
  );
}

/** The directory a command runs in; file calls carry it in their path. */
export function callDirectory(call: ToolCall): string | null {
  return call.tool === "run_command" ? (call.args.cwd ?? ROOT_DIRECTORY) : null;
}

export function CallPlace({
  runner,
  directory,
}: {
  runner: string | null;
  directory: string | null;
}) {
  if (!runner && !directory) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
      {runner && (
        <span className="flex min-w-0 items-center gap-1">
          <Server className="size-3.5 shrink-0" aria-label="Runner" />
          <span className="break-all">{runner}</span>
        </span>
      )}
      {directory && (
        <span className="flex min-w-0 items-center gap-1">
          <Folder className="size-3.5 shrink-0" aria-label="目录" />
          <span className="break-all">{directory}</span>
        </span>
      )}
    </div>
  );
}

const RunnerArgument = z
  .object({ runner: z.string().optional().catch(undefined) })
  .catch({});

/** Reads the model's raw arguments; a call the protocol cannot parse keeps `call: null`. */
export function parseModelCall(call: ModelToolCall): {
  call: ToolCall | null;
  runner: string | undefined;
} {
  let args: unknown;
  try {
    args = JSON.parse(call.arguments);
  } catch {
    args = undefined;
  }
  const runner = RunnerArgument.parse(args).runner;
  return { call: toRunnerCall(call.name, args), runner };
}

/** The model names a local MCP server as `connection`; the Runner wire calls it `server`. */
function toRunnerCall(name: string, args: unknown): ToolCall | null {
  if (name === "mcp_call") {
    const mcp = McpCallArgs.safeParse(args);
    if (!mcp.success || !mcp.data.runner) return null;
    const { connection, arguments: toolArguments = {}, ...rest } = mcp.data;
    args = { ...rest, server: connection, arguments: toolArguments };
  }
  const parsed = ToolCall.safeParse({ tool: name, args });
  return parsed.success ? parsed.data : null;
}

export function ToolCallView({
  call,
  phase,
  runnerNames,
}: {
  call: ModelToolCall;
  phase: ToolCallPhase;
  /** Runner id → name, to show a name where the log holds an id. */
  runnerNames: ReadonlyMap<string, string>;
}) {
  const parsed = parseModelCall(call);
  const runnerRef = (phase.phase === "done" ? phase.runnerId : null) ?? parsed.runner;
  const Icon = parsed.call ? toolIcon[parsed.call.tool] : Wrench;
  const detail = phaseDetail(phase);
  const output = phaseOutput(phase);
  return (
    <div className="overflow-hidden rounded-lg border border-border text-sm">
      <div className="flex items-start gap-2 px-3 py-2">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          {parsed.call ? (
            <CallTarget call={parsed.call} />
          ) : (
            <code className="font-mono break-all">
              {call.name} {call.arguments}
            </code>
          )}
          <CallPlace
            runner={runnerRef ? (runnerNames.get(runnerRef) ?? runnerRef) : null}
            directory={parsed.call && callDirectory(parsed.call)}
          />
        </div>
        <PhaseBadge phase={phase} />
      </div>
      {detail && <p className="px-3 pb-2 break-all text-danger">{detail}</p>}
      {output.length > 0 && (
        <OutputBox chunks={output} follow={phase.phase === "running"} />
      )}
    </div>
  );
}

function PhaseBadge({ phase }: { phase: ToolCallPhase }) {
  switch (phase.phase) {
    case "running":
      return (
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted">
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          运行中
        </span>
      );
    case "awaiting_approval":
      return <Badge tone="warning">等待审批</Badge>;
    case "interrupted":
      return <Badge tone="muted">未完成</Badge>;
    case "done": {
      const { result } = phase;
      if (result.outcome === "ok" && result.exitCode !== undefined) {
        return (
          <Badge tone={result.exitCode === 0 ? "success" : "warning"}>
            {`退出码 ${result.exitCode}`}
          </Badge>
        );
      }
      const { label, tone } = outcomeLabel[result.outcome];
      return <Badge tone={tone}>{label}</Badge>;
    }
  }
}

function Badge({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className={`shrink-0 text-xs font-medium ${toneClass[tone]}`}>
      {children}
    </span>
  );
}

function phaseDetail(phase: ToolCallPhase): string | null {
  if (phase.phase !== "done") return null;
  const { result } = phase;
  switch (result.outcome) {
    case "denied":
      return result.reason;
    case "error":
    case "unavailable":
      return result.message;
    default:
      return null;
  }
}

function phaseOutput(phase: ToolCallPhase): OutputChunk[] {
  switch (phase.phase) {
    case "running":
    case "interrupted":
      return phase.output;
    case "awaiting_approval":
      return [];
    case "done": {
      const { result } = phase;
      const text =
        result.outcome === "ok" ||
        result.outcome === "cancelled" ||
        result.outcome === "timeout"
          ? result.text
          : "";
      return text ? [{ stream: "stdout", text }] : [];
    }
  }
}

function OutputBox({ chunks, follow }: { chunks: OutputChunk[]; follow: boolean }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [chunks, follow]);
  return (
    <pre
      ref={box}
      className="max-h-60 overflow-y-auto border-t border-border bg-surface px-3 py-2 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap"
    >
      {chunks.map((chunk, index) => (
        <span
          key={index}
          className={chunk.stream === "stderr" ? "text-danger" : undefined}
        >
          {chunk.text}
        </span>
      ))}
    </pre>
  );
}
