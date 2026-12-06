import type { ModelToolCall, ToolName } from "@prism/protocol";
import type { LucideIcon } from "lucide-react";
import type { OutputChunk, ToolCallPhase } from "../lib/session-state.ts";
import { McpCallArgs, ToolCall } from "@prism/protocol";
import {
  ChevronRight,
  FilePen,
  FilePlus,
  FileText,
  Folder,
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
          <pre className="mt-1.5 max-h-40 overflow-y-auto rounded-lg bg-background/60 px-2.5 py-1.5 font-mono text-xs break-all whitespace-pre-wrap">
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

/** One line of small tinted text, as in dsh; it opens to the arguments and output. */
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
  const running = phase.phase === "running";
  const status = phaseStatus(phase);
  const detail = phaseDetail(phase);
  const output = phaseOutput(phase);
  const command = !parsed.call || parsed.call.tool === "run_command";
  return (
    <details className="group min-w-0 text-[13px]">
      <summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 py-0.5 text-accent transition-opacity select-none hover:opacity-75 [&::-webkit-details-marker]:hidden">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span
          className={`min-w-0 truncate ${command ? "font-mono text-xs" : ""} ${running ? "shimmer" : ""}`}
        >
          {parsed.call ? callSummary(parsed.call) : call.name}
        </span>
        {running && <span className="sr-only">运行中</span>}
        {status && !status.quiet && <Status {...status} />}
        <ChevronRight
          className="size-3.5 shrink-0 opacity-50 transition-transform duration-200 group-open:rotate-90"
          aria-hidden
        />
      </summary>
      <div className="mt-1 mb-1.5 ml-5 overflow-hidden rounded-xl bg-surface text-sm">
        <div className="px-3 py-2">
          {parsed.call ? (
            <CallTarget call={parsed.call} />
          ) : (
            <code className="font-mono break-all">
              {call.name} {call.arguments}
            </code>
          )}
          <div className="flex flex-wrap items-end justify-between gap-x-3">
            <CallPlace
              runner={runnerRef ? (runnerNames.get(runnerRef) ?? runnerRef) : null}
              directory={parsed.call && callDirectory(parsed.call)}
            />
            {status?.quiet && <Status {...status} />}
          </div>
        </div>
        {detail && <p className="px-3 pb-2 break-all text-danger">{detail}</p>}
        {output.length > 0 && <OutputBox chunks={output} follow={running} />}
      </div>
    </details>
  );
}

/** The collapsed line: the command, the MCP tool, or the verb and the path. */
function callSummary(call: ToolCall): string {
  switch (call.tool) {
    case "run_command":
      return call.args.command.replace(/\s+/g, " ").trim();
    case "mcp_call":
      return `${call.args.server} · ${call.args.name}`;
    default:
      return `${fileVerb[call.tool]} ${call.args.path}`;
  }
}

/** A quiet status (success, cancelled) stays inside the details; the rest shows on the line. */
function phaseStatus(
  phase: ToolCallPhase,
): { label: string; tone: Tone; quiet: boolean } | null {
  switch (phase.phase) {
    case "running":
      return null;
    case "awaiting_approval":
      return { label: "等待审批", tone: "warning", quiet: false };
    case "interrupted":
      return { label: "未完成", tone: "muted", quiet: false };
    case "done": {
      const { result } = phase;
      if (result.outcome === "ok" && result.exitCode !== undefined) {
        return {
          label: `退出码 ${result.exitCode}`,
          tone: result.exitCode === 0 ? "success" : "warning",
          quiet: result.exitCode === 0,
        };
      }
      const { label, tone } = outcomeLabel[result.outcome];
      return { label, tone, quiet: tone === "success" };
    }
  }
}

function Status({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span
      className={`shrink-0 text-xs font-medium whitespace-nowrap ${toneClass[tone]}`}
    >
      {label}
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
      className="mx-2 mb-2 max-h-60 overflow-y-auto rounded-lg bg-background/70 px-3 py-2 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap"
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
