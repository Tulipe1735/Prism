import type { InstructionFile, ToolCall } from "@prism/protocol";
import type { Target } from "./paths.ts";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isInside, resolveInRoot } from "./paths.ts";

const MAX_BYTES = 16_384;

/** Loads instruction files from the real root down to the resolved call directory. */
export async function newInstructions(
  root: string,
  target: Target,
  tool: ToolCall["tool"],
  known: Record<string, string>,
): Promise<InstructionFile[]> {
  if (!target.inside) return [];
  const realRoot = await realpath(root);
  const directory = tool === "run_command" ? target.path : path.dirname(target.path);
  if (!isInside(realRoot, directory)) return [];

  const relative = path.relative(realRoot, directory);
  const directories = [realRoot];
  for (const part of relative.split(path.sep).filter(Boolean)) {
    directories.push(path.join(directories.at(-1)!, part));
  }

  const files: InstructionFile[] = [];
  for (const dir of directories) {
    const name = path.join(dir, "AGENTS.md");
    const file = await resolveInRoot(realRoot, name);
    if (!file.inside) continue;
    const text = await readInstructions(file.path);
    if (text === undefined) continue;
    const digest = createHash("sha256").update(text).digest("hex");
    if (known[name] !== digest) files.push({ path: name, text, digest });
  }
  return files;
}

async function readInstructions(file: string): Promise<string | undefined> {
  try {
    if (!(await stat(file)).isFile()) return undefined;
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length);
      const text = buffer.subarray(0, Math.min(bytesRead, MAX_BYTES)).toString("utf8");
      return bytesRead > MAX_BYTES
        ? `${text}\n[AGENTS.md truncated after ${MAX_BYTES} bytes.]`
        : text;
    } finally {
      await handle.close();
    }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
  }
}
