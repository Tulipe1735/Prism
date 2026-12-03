import { z } from "zod";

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
export const McpListToolsArgs = z.object({ connection: McpConnectionId });
export const McpCallArgs = McpListToolsArgs.extend({
  name: z.string().min(1).max(256),
  arguments: z.record(z.string(), z.unknown()).optional(),
});
