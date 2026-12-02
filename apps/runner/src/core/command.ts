import type { OutputStream, Shell, ToolResult } from "@prism/protocol";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { constants } from "node:os";
import path from "node:path";
import process from "node:process";

export const DEFAULT_TIMEOUT_MS = 120_000;
/** Characters of output a result keeps; the stream carries everything. */
export const OUTPUT_LIMIT = 50_000;
/** How long to keep reading after the shell exits while a background child holds its pipes. */
const DRAIN_MS = 500;

export interface Invocation {
  file: string;
  args: string[];
}

const POWERSHELL_PRELUDE = [
  "$ProgressPreference = 'SilentlyContinue'",
  "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
  "$OutputEncoding = [Console]::OutputEncoding",
].join("; ");

/** The process that runs `command` in `shell`: `bash -c`, or PowerShell with UTF-8 output. */
export function shellInvocation(
  shell: Shell,
  command: string,
  hasPwsh: boolean,
): Invocation {
  if (shell === "bash") return { file: "bash", args: ["-c", command] };
  return {
    file: hasPwsh ? "pwsh" : "powershell.exe",
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `${POWERSHELL_PRELUDE}\n${command}`,
    ],
  };
}

/** Windows has no process groups; taskkill walks the tree. */
export function windowsTreeKill(pid: number): Invocation {
  return { file: "taskkill", args: ["/pid", String(pid), "/T", "/F"] };
}

export interface RunOptions {
  shell: Shell;
  cwd: string;
  timeoutMs?: number;
  signal: AbortSignal;
  onOutput: (stream: OutputStream, chunk: string) => void;
}

/**
 * Runs a command, streaming output as it arrives. A non-zero exit is still `ok`. Cancel
 * and timeout kill the whole process tree and return the output so far.
 */
export async function runCommand(
  command: string,
  options: RunOptions,
): Promise<ToolResult> {
  const cwd = await stat(options.cwd).catch(() => undefined);
  if (!cwd?.isDirectory()) {
    return { outcome: "error", message: `cwd is not a directory: ${options.cwd}` };
  }

  const { file, args } = shellInvocation(options.shell, command, hasPwsh());
  const child = spawn(file, args, {
    cwd: options.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group, so a kill reaches every descendant.
    detached: process.platform !== "win32",
    windowsHide: true,
  });

  let text = "";
  let total = 0;
  for (const stream of ["stdout", "stderr"] as const) {
    child[stream].setEncoding("utf8");
    child[stream].on("data", (chunk: string) => {
      total += chunk.length;
      text += chunk;
      if (text.length > 2 * OUTPUT_LIMIT) text = text.slice(-OUTPUT_LIMIT);
      options.onOutput(stream, chunk);
    });
  }
  const output = (): string =>
    total > OUTPUT_LIMIT
      ? `[output truncated: showing the last ${OUTPUT_LIMIT} of ${total} characters]\n${text.slice(-OUTPUT_LIMIT)}`
      : text;

  let stopped: "cancelled" | "timeout" | undefined;
  const stop = (reason: "cancelled" | "timeout"): void => {
    stopped ??= reason;
    killTree(child);
  };
  const timer = setTimeout(
    () => stop("timeout"),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const onAbort = (): void => stop("cancelled");
  options.signal.addEventListener("abort", onAbort, { once: true });
  if (options.signal.aborted) onAbort();

  try {
    const ended = await exited(child);
    if (ended instanceof Error) return { outcome: "error", message: ended.message };
    if (stopped !== undefined) return { outcome: stopped, text: output() };
    return { outcome: "ok", text: output(), exitCode: ended };
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener("abort", onAbort);
  }
}

/** Resolves with the exit code (128 + signal when killed), or the spawn error. */
function exited(child: ChildProcess): Promise<number | Error> {
  return new Promise((resolve) => {
    child.once("error", resolve);
    child.once("exit", (code, signal) => {
      const exitCode = code ?? 128 + (signal ? constants.signals[signal] : 0);
      // A background child may hold the pipes open; read what is buffered, then let go.
      const drain = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        resolve(exitCode);
      }, DRAIN_MS);
      child.once("close", () => {
        clearTimeout(drain);
        resolve(exitCode);
      });
    });
  });
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    const { file, args } = windowsTreeKill(child.pid);
    spawn(file, args, { stdio: "ignore", windowsHide: true }).on("error", () => {});
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
}

let pwsh: boolean | undefined;

/** PowerShell 7 when it is on PATH, else Windows PowerShell 5.1. */
function hasPwsh(): boolean {
  if (process.platform !== "win32") return false;
  pwsh ??= (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir !== "" && existsSync(path.join(dir, "pwsh.exe")));
  return pwsh;
}
