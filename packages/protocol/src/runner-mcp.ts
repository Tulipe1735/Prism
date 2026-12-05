import { z } from "zod";

export const RunnerMcpServerName = z.string().min(1).max(128);
export const McpToolName = z.string().min(1).max(256);
export const McpArguments = z.record(z.string(), z.unknown());
export const RunnerMcpTimeout = z.number().int().positive().max(3_600_000);

/** The call on the Runner wire and in an approval card. */
export const RunnerMcpCallArgs = z.object({
  server: RunnerMcpServerName,
  name: McpToolName,
  arguments: McpArguments,
  /** Defaults to 120 seconds, starting after approval. */
  timeoutMs: RunnerMcpTimeout.optional(),
});

export const RunnerMcpTool = z.object({
  name: McpToolName,
  description: z.string().max(4_096).optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z
    .object({
      title: z.string().max(256).optional(),
      readOnlyHint: z.boolean().optional(),
      destructiveHint: z.boolean().optional(),
      idempotentHint: z.boolean().optional(),
      openWorldHint: z.boolean().optional(),
    })
    .optional(),
});

const serverStatus = {
  name: RunnerMcpServerName,
  status: z.enum(["ready", "failed"]),
  error: z.string().min(1).max(1_024).optional(),
};
const reportError = z.string().min(1).max(1_024).optional();

/** Full discovery snapshot. A failed server reports zero tools. */
export const RunnerMcpReport = z.object({
  servers: z
    .array(
      z
        .object({ ...serverStatus, tools: z.array(RunnerMcpTool).max(128) })
        .refine((server) => JSON.stringify(server).length <= 131_072, {
          message: "MCP server report is too large.",
        }),
    )
    .max(16),
  /** An unreadable or invalid mcp.json. */
  error: reportError,
});
export type RunnerMcpReport = z.infer<typeof RunnerMcpReport>;

/** Workbench snapshot, without tool schemas. */
export const RunnerMcpView = z.object({
  servers: z
    .array(z.object({ ...serverStatus, toolCount: z.number().int().min(0).max(128) }))
    .max(16),
  error: reportError,
});
export type RunnerMcpView = z.infer<typeof RunnerMcpView>;

/** Text is preserved within the output limit. Non-text content carries a summary. */
export const RunnerMcpResult = z.object({
  isError: z.boolean(),
  content: z
    .array(
      z.object({
        type: z.enum([
          "text",
          "image",
          "audio",
          "resource",
          "resource_link",
          "structured",
        ]),
        text: z.string().max(50_000),
      }),
    )
    .max(128),
});
