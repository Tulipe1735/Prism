import { z } from "zod";
import { McpArguments, McpToolName, RunnerMcpTimeout } from "./runner-mcp.ts";
import { RunnerId } from "./runner.ts";

export const McpConnectionId = z.string().uuid();
export const McpConnection = z.object({
  id: McpConnectionId,
  name: z.string().min(1).max(64),
  url: z.url({ protocol: /^https$/ }).max(2048),
  auth: z.enum(["oauth", "bearer"]),
  connected: z.boolean(),
});
export type McpConnection = z.infer<typeof McpConnection>;

export const AddMcpConnection = McpConnection.pick({ name: true, url: true }).and(
  z.discriminatedUnion("auth", [
    z.object({ auth: z.literal("oauth") }),
    z.object({ auth: z.literal("bearer"), token: z.string().min(1).max(16_384) }),
  ]),
);
export type AddMcpConnection = z.infer<typeof AddMcpConnection>;
export const FinishMcpOAuth = z.object({
  state: z.string().min(1).max(128),
  code: z.string().min(1).max(4096),
});
export const StartMcpOAuth = z.object({ authorizationUrl: z.string().url() });
export const McpToolNames = z.array(z.string());
/** Flat model parameters. Dispatch validates the connection against its target. */
export const McpListToolsArgs = z.object({
  connection: z
    .string()
    .min(1)
    .max(128)
    .describe(
      "Local MCP server name if runner is set, otherwise the remote MCP connection UUID.",
    ),
  runner: RunnerId.optional().describe(
    "Set this to the Runner id to use a local MCP server.",
  ),
});
export const McpCallArgs = McpListToolsArgs.extend({
  name: McpToolName,
  arguments: McpArguments.optional(),
  timeoutMs: RunnerMcpTimeout.optional().describe(
    "Local MCP calls only. Execution timeout in milliseconds, default 120000.",
  ),
});
