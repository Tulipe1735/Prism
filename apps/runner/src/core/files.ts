import type { ToolResult } from "@prism/protocol";
import { Buffer } from "node:buffer";
import {
  mkdir,
  readFile as readBytes,
  writeFile as writeBytes,
} from "node:fs/promises";
import path from "node:path";

export const READ_LINE_LIMIT = 2_000;
export const READ_CHAR_LIMIT = 50_000;

/** Reads lines `offset` (1-based) on, up to `limit` lines and the character cap. */
export async function readFile(
  file: string,
  offset = 1,
  limit = READ_LINE_LIMIT,
): Promise<ToolResult> {
  const bytes = await readBytes(file);
  if (bytes.subarray(0, 8_000).includes(0)) {
    return { outcome: "error", message: `${file} is a binary file.` };
  }
  const lines = bytes.toString("utf8").split("\n");
  if (lines.at(-1) === "") lines.pop();

  const shown: string[] = [];
  let size = 0;
  for (const line of lines.slice(offset - 1, offset - 1 + limit)) {
    if (size + line.length > READ_CHAR_LIMIT) {
      if (shown.length === 0) shown.push(line.slice(0, READ_CHAR_LIMIT));
      break;
    }
    shown.push(line);
    size += line.length + 1;
  }

  const last = offset - 1 + shown.length;
  if (shown.length === 0) {
    return { outcome: "ok", text: `[${file} has ${lines.length} lines.]` };
  }
  const text = shown.join("\n");
  if (last >= lines.length) return { outcome: "ok", text };
  return {
    outcome: "ok",
    text: `${text}\n\n[Showing lines ${offset}-${last} of ${lines.length}. Continue with offset ${last + 1}.]`,
  };
}

/** Writes the whole file, creating missing parent directories. */
export async function writeFile(file: string, content: string): Promise<ToolResult> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeBytes(file, content);
  return {
    outcome: "ok",
    text: `Wrote ${Buffer.byteLength(content)} bytes to ${file}.`,
  };
}

/** Replaces the single occurrence of `oldText`; zero or several is an error. */
export async function editFile(
  file: string,
  oldText: string,
  newText: string,
): Promise<ToolResult> {
  const content = await readBytes(file, "utf8");
  // Models write \n; match a CRLF file's line endings rather than fail on them.
  const eol = content.includes("\r\n") && !oldText.includes("\r") ? "\r\n" : "\n";
  const search = oldText.replaceAll("\n", eol);
  const count = content.split(search).length - 1;
  if (count !== 1) {
    return {
      outcome: "error",
      message: `oldText must occur exactly once in ${file}; it occurs ${count} times.`,
    };
  }
  const at = content.indexOf(search);
  await writeBytes(
    file,
    content.slice(0, at) +
      newText.replaceAll("\n", eol) +
      content.slice(at + search.length),
  );
  return { outcome: "ok", text: `Edited ${file}.` };
}
