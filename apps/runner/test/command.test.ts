import type { OutputStream } from "@prism/protocol";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  OUTPUT_LIMIT,
  runCommand,
  shellInvocation,
  windowsTreeKill,
} from "../src/core/command.ts";

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "prism-command-"));
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

interface Chunk {
  stream: OutputStream;
  chunk: string;
}

function run(
  command: string,
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    onChunk?: (chunk: Chunk) => void;
  } = {},
): { chunks: Chunk[]; result: ReturnType<typeof runCommand> } {
  const chunks: Chunk[] = [];
  const result = runCommand(command, {
    shell: "bash",
    cwd,
    timeoutMs: options.timeoutMs,
    signal: options.signal ?? new AbortController().signal,
    onOutput: (stream, chunk) => {
      chunks.push({ stream, chunk });
      options.onChunk?.({ stream, chunk });
    },
  });
  return { chunks, result };
}

/** Resolves with the first output chunk. */
function firstChunk(): { onChunk: (chunk: Chunk) => void; chunk: Promise<string> } {
  let onChunk!: (chunk: Chunk) => void;
  const chunk = new Promise<string>((resolve) => {
    onChunk = ({ chunk }) => resolve(chunk);
  });
  return { onChunk, chunk };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // A killed process nobody has reaped yet is a zombie: dead, but still listed.
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return true;
  }
}

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

describe("runCommand with bash", () => {
  it("streams output before the command finishes", async () => {
    const controller = new AbortController();
    const first = firstChunk();
    const { result } = run("echo first; sleep 10; echo second", {
      signal: controller.signal,
      onChunk: first.onChunk,
    });
    let settled = false;
    void result.then(() => {
      settled = true;
    });

    expect(await first.chunk).toBe("first\n");
    expect(settled).toBe(false);
    controller.abort();
    await result;
  });

  it("labels stdout and stderr and keeps both in the result", async () => {
    const { chunks, result } = run("echo out; echo err >&2");
    expect(await result).toEqual({
      outcome: "ok",
      text: expect.stringMatching(/out\n[\s\S]*err\n|err\n[\s\S]*out\n/),
      exitCode: 0,
    });
    const joined = (stream: OutputStream): string =>
      chunks
        .filter((c) => c.stream === stream)
        .map((c) => c.chunk)
        .join("");
    expect(joined("stdout")).toBe("out\n");
    expect(joined("stderr")).toBe("err\n");
  });

  it("reports a non-zero exit as ok with its exit code", async () => {
    expect(await run("echo partial; exit 3").result).toEqual({
      outcome: "ok",
      text: "partial\n",
      exitCode: 3,
    });
  });

  it("runs in the given cwd", async () => {
    expect(await run("pwd").result).toMatchObject({ text: `${cwd}\n` });
  });

  it("fails clearly when the cwd does not exist", async () => {
    const missing = path.join(cwd, "missing");
    const result = await runCommand("ls", {
      shell: "bash",
      cwd: missing,
      signal: new AbortController().signal,
      onOutput: () => {},
    });
    expect(result).toEqual({
      outcome: "error",
      message: expect.stringContaining(missing),
    });
  });

  it("cancel kills the whole process tree and returns the output so far", async () => {
    const controller = new AbortController();
    const first = firstChunk();
    const { result } = run("sleep 30 & echo $!; wait", {
      signal: controller.signal,
      onChunk: first.onChunk,
    });
    const grandchild = Number((await first.chunk).trim());
    expect(isAlive(grandchild)).toBe(true);

    controller.abort();

    expect(await result).toEqual({ outcome: "cancelled", text: `${grandchild}\n` });
    expect(await waitUntilGone(grandchild)).toBe(true);
  });

  it("timeout kills the whole process tree and returns the output so far", async () => {
    const first = firstChunk();
    const started = Date.now();
    const { result } = run("sleep 30 & echo $!; wait", {
      timeoutMs: 300,
      onChunk: first.onChunk,
    });
    const grandchild = Number((await first.chunk).trim());

    expect(await result).toEqual({ outcome: "timeout", text: `${grandchild}\n` });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await waitUntilGone(grandchild)).toBe(true);
  });

  it("returns when the shell exits even if a background child holds its output", async () => {
    const first = firstChunk();
    const { result } = run("sleep 30 & echo $!", { onChunk: first.onChunk });
    const grandchild = Number((await first.chunk).trim());
    try {
      expect(await result).toEqual({
        outcome: "ok",
        text: `${grandchild}\n`,
        exitCode: 0,
      });
    } finally {
      process.kill(grandchild, "SIGKILL");
    }
  });

  it("caps the result to the tail of the output but streams all of it", async () => {
    const lines = Array.from({ length: 30_000 }, (_, i) => `${i + 1}\n`).join("");
    const { chunks, result } = run("seq 1 30000");
    const outcome = await result;

    expect(chunks.map((c) => c.chunk).join("")).toBe(lines);
    expect(outcome).toEqual({
      outcome: "ok",
      text: `[output truncated: showing the last ${OUTPUT_LIMIT} of ${lines.length} characters]\n${lines.slice(-OUTPUT_LIMIT)}`,
      exitCode: 0,
    });
  });
});

describe("PowerShell command construction", () => {
  it("prefers pwsh and runs non-interactively with UTF-8 output", () => {
    const { file, args } = shellInvocation("powershell", "Get-ChildItem", true);
    expect(file).toBe("pwsh");
    expect(args.slice(0, 4)).toEqual([
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
    ]);
    const script = args[4]!;
    expect(script).toContain("[Console]::OutputEncoding = [System.Text.UTF8Encoding]");
    expect(script.endsWith("\nGet-ChildItem")).toBe(true);
    expect(args).toHaveLength(5);
  });

  it("falls back to Windows PowerShell", () => {
    expect(shellInvocation("powershell", "dir", false).file).toBe("powershell.exe");
  });

  it("runs bash with -c", () => {
    expect(shellInvocation("bash", "ls -la", false)).toEqual({
      file: "bash",
      args: ["-c", "ls -la"],
    });
  });

  it("kills a Windows process tree with taskkill", () => {
    expect(windowsTreeKill(4242)).toEqual({
      file: "taskkill",
      args: ["/pid", "4242", "/T", "/F"],
    });
  });
});
