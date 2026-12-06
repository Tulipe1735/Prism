import { z } from "zod";
import { RunnerCliReport } from "./runner-cli.ts";
import { RunnerId } from "./runner-id.ts";
import { RunnerMcpCallArgs, RunnerMcpReport, RunnerMcpResult } from "./runner-mcp.ts";
import { CachedSkill, SkillName } from "./skills.ts";

export { RunnerId } from "./runner-id.ts";

export const LoadSkillArgs = z.object({ name: SkillName, runner: RunnerId.optional() });

export const ToolCallId = z.string().min(1).brand<"ToolCallId">();
export type ToolCallId = z.infer<typeof ToolCallId>;

/** The ceiling a Runner enforces. Only the user on that machine sets it. */
export const PermissionLevel = z.enum(["read-only", "root-write", "full-access"]);
export type PermissionLevel = z.infer<typeof PermissionLevel>;

/** How commands and local MCP calls are approved under `root-write`. */
export const ApprovalMode = z.enum(["ask", "auto"]);
export type ApprovalMode = z.infer<typeof ApprovalMode>;

export const Environment = z.enum(["windows", "wsl", "linux", "macos"]);
export type Environment = z.infer<typeof Environment>;

export const Shell = z.enum(["powershell", "bash"]);
export type Shell = z.infer<typeof Shell>;

/** What a Runner says about itself before it is bound to an account. */
export const RunnerDescription = z.object({
  name: z.string().min(1).max(64),
  environment: Environment,
  shell: Shell,
});
export type RunnerDescription = z.infer<typeof RunnerDescription>;

/** Whether root-write command execution is confined by the OS. */
export const RunnerSandbox = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("active"),
    kind: z.enum(["landlock", "seatbelt"]),
    writableFiles: z.array(z.string().min(1)).optional(),
  }),
  z.object({ status: z.literal("unavailable"), reason: z.string().min(1) }),
]);
export type RunnerSandbox = z.infer<typeof RunnerSandbox>;

/** The Runner's local permission scope, reported on every connection. */
export const PermissionScope = z.object({
  root: z.string().min(1),
  level: PermissionLevel,
  /** Effective directory allowlist for an active command sandbox. */
  writableDirs: z.array(z.string().min(1)).optional(),
});
export type PermissionScope = z.infer<typeof PermissionScope>;

/** Paths are relative to the Runner's root directory, or absolute inside it. */
const FilePath = z.string().min(1);

export const RunCommandArgs = z.object({
  command: z.string().min(1),
  /** Defaults to the root directory. */
  cwd: FilePath.optional(),
  timeoutMs: z.number().int().positive().max(3_600_000).optional(),
});

export const ReadFileArgs = z.object({
  path: FilePath,
  /** 1-based first line. */
  offset: z.number().int().min(1).optional(),
  limit: z.number().int().positive().optional(),
});

export const WriteFileArgs = z.object({
  path: FilePath,
  content: z.string(),
});

/** Replaces exactly one occurrence of `oldText`. */
export const EditFileArgs = z.object({
  path: FilePath,
  oldText: z.string().min(1),
  newText: z.string(),
});

export const ToolCall = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("run_command"), args: RunCommandArgs }),
  z.object({ tool: z.literal("read_file"), args: ReadFileArgs }),
  z.object({ tool: z.literal("write_file"), args: WriteFileArgs }),
  z.object({ tool: z.literal("edit_file"), args: EditFileArgs }),
  z.object({ tool: z.literal("mcp_call"), args: RunnerMcpCallArgs }),
]);
export type ToolCall = z.infer<typeof ToolCall>;
export type ToolName = ToolCall["tool"];

export const InstructionFile = z.object({
  path: FilePath,
  digest: z.string(),
  text: z.string(),
});
export type InstructionFile = z.infer<typeof InstructionFile>;

/**
 * How one tool call ended.
 * - `ok`: the tool ran; a command's non-zero exit is still `ok` with its `exitCode`.
 * - `denied`: the Runner's permission scope forbids it; approval cannot lift it.
 * - `refused`: the user rejected the approval.
 * - `error`: the tool failed (missing file, unmatched edit, spawn failure).
 * - `cancelled` / `timeout`: execution stopped; `text` holds output so far.
 * - `unavailable`: the Server could not reach the Runner (offline, unknown, revoked).
 * - `instructions`: the Runner deferred execution to return applicable AGENTS.md files.
 */
export const ToolResult = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("ok"),
    text: z.string(),
    exitCode: z.number().int().optional(),
    mcp: RunnerMcpResult.optional(),
  }),
  z.object({ outcome: z.literal("denied"), reason: z.string() }),
  z.object({ outcome: z.literal("refused") }),
  z.object({
    outcome: z.literal("error"),
    message: z.string(),
    mcp: RunnerMcpResult.optional(),
  }),
  z.object({ outcome: z.literal("cancelled"), text: z.string() }),
  z.object({ outcome: z.literal("timeout"), text: z.string() }),
  z.object({ outcome: z.literal("unavailable"), message: z.string() }),
  z.object({
    outcome: z.literal("instructions"),
    files: z.array(InstructionFile).min(1),
  }),
]);
export type ToolResult = z.infer<typeof ToolResult>;

export const OutputStream = z.enum(["stdout", "stderr"]);
export type OutputStream = z.infer<typeof OutputStream>;

/** Frames the Server sends over the Runner's WebSocket. */
export const ServerFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("cache_skill"), id: ToolCallId, skill: CachedSkill }),
  z.object({
    type: z.literal("call"),
    id: ToolCallId,
    call: ToolCall,
    /** When present, return newly discovered AGENTS.md before executing the call. */
    knownInstructions: z.record(z.string(), z.string()).optional(),
  }),
  z.object({ type: z.literal("approval"), id: ToolCallId, granted: z.boolean() }),
  z.object({ type: z.literal("cancel"), id: ToolCallId }),
  z.object({ type: z.literal("set_approval_mode"), mode: ApprovalMode }),
]);
export type ServerFrame = z.infer<typeof ServerFrame>;

/** Frames a Runner sends over its WebSocket. `hello` comes first, once. */
export const RunnerFrame = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    version: z.string().min(1),
    scope: PermissionScope.extend({ sandbox: RunnerSandbox.nullable() }),
  }),
  RunnerMcpReport.extend({ type: z.literal("mcp_servers") }),
  z.strictObject({ type: z.literal("cli_anything"), clis: RunnerCliReport }),
  z.object({
    type: z.literal("approval_required"),
    id: ToolCallId,
    reason: z.string(),
  }),
  z.object({
    type: z.literal("output"),
    id: ToolCallId,
    stream: OutputStream,
    chunk: z.string(),
  }),
  z.object({ type: z.literal("result"), id: ToolCallId, result: ToolResult }),
]);
export type RunnerFrame = z.infer<typeof RunnerFrame>;

/** WebSocket close codes the Server uses to end a Runner connection. */
export const RunnerCloseCode = {
  /** The token was revoked or never valid; the Runner exits and asks to reconnect. */
  revoked: 4401,
  /** The same Runner connected again; the older connection closes. */
  replaced: 4409,
  /** A frame failed validation. */
  protocolError: 4400,
} as const;

/** Unauthenticated device-code flow that binds a new Runner to an account. */
export const DeviceStartRequest = z.object({ runner: RunnerDescription });
export const DeviceStartResponse = z.object({
  deviceCode: z.string().min(1),
  userCode: z.string().min(1),
  verificationUrl: z.string().url(),
  intervalSeconds: z.number().int().positive(),
  expiresInSeconds: z.number().int().positive(),
});
export type DeviceStartResponse = z.infer<typeof DeviceStartResponse>;

export const DeviceTokenRequest = z.object({ deviceCode: z.string().min(1) });
export const DeviceTokenResponse = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("expired") }),
  z.object({
    status: z.literal("approved"),
    runnerId: RunnerId,
    token: z.string().min(1),
  }),
]);
export type DeviceTokenResponse = z.infer<typeof DeviceTokenResponse>;
