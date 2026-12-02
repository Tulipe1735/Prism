import type { OutputStream, Shell, ToolCall, ToolResult } from "@prism/protocol";
import { runCommand } from "./command.ts";
import { editFile, readFile, writeFile } from "./files.ts";
import { resolveInRoot, type Target } from "./paths.ts";

/** Resolves the call's path, or its cwd (the root by default), against the root. */
export function locate(call: ToolCall, root: string): Promise<Target> {
  return resolveInRoot(
    root,
    call.tool === "run_command" ? (call.args.cwd ?? ".") : call.args.path,
  );
}

export interface ExecuteContext {
  shell: Shell;
  signal: AbortSignal;
  onOutput: (stream: OutputStream, chunk: string) => void;
}

/** Runs an allowed call at its located target. A failure becomes an `error` result. */
export async function execute(
  call: ToolCall,
  target: Target,
  context: ExecuteContext,
): Promise<ToolResult> {
  try {
    switch (call.tool) {
      case "run_command":
        return await runCommand(call.args.command, {
          ...context,
          cwd: target.path,
          timeoutMs: call.args.timeoutMs,
        });
      case "read_file":
        return await readFile(target.path, call.args.offset, call.args.limit);
      case "write_file":
        return await writeFile(target.path, call.args.content);
      case "edit_file":
        return await editFile(target.path, call.args.oldText, call.args.newText);
    }
  } catch (error) {
    return { outcome: "error", message: (error as Error).message };
  }
}
