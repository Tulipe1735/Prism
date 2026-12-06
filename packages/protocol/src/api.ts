import { z } from "zod";
import { RunnerCliViews } from "./runner-cli.ts";
import { RunnerMcpView } from "./runner-mcp.ts";
import {
  ApprovalMode,
  OutputStream,
  PermissionScope,
  RunnerDescription,
  RunnerId,
  RunnerSandbox,
  ToolCall,
  ToolCallId,
  ToolResult,
} from "./runner.ts";

/**
 * Workbench ↔ Server. Public routes (all JSON):
 *   POST   /auth/sign-in                    SignInRequest → AuthTokenResponse
 *   GET    /invites/:token                  → InviteView
 *   POST   /invites/:token                  AcceptInviteRequest → AuthTokenResponse
 *   POST   /password-resets/:token          ResetPasswordRequest → 204
 *
 * All other routes need the signed-in user's bearer token.
 *   POST   /auth/sign-out                  → 204
 *   GET    /me                             → MeView
 *   GET    /runners                         → RunnerView[]
 *   PATCH  /runners/:id                     UpdateRunnerRequest → RunnerView
 *   POST   /runners/:id/cli-anything/:name/import → SkillView
 *   DELETE /runners/:id                     revoke; the Runner disconnects at once
 *   POST   /device/approve                  ApproveDeviceRequest → ApproveDeviceResponse
 *   GET    /settings/model                  → ModelSettingsView
 *   PUT    /settings/model                  UpdateModelSettingsRequest → ModelSettingsView
 *   GET    /sessions                        → SessionSummary[]
 *   POST   /sessions                        → SessionSummary
 *   GET    /sessions/:id                    → SessionView
 *   POST   /sessions/:id/messages           SendMessageRequest → 202
 *   POST   /sessions/:id/approvals/:callId  AnswerApprovalRequest → 204
 *   POST   /sessions/:id/cancel             → 204
 *   GET    /sessions/:id/events             SSE stream of SessionEvent
 * Errors are `ApiError` with a non-2xx status.
 */

export const SessionId = z.string().min(1).brand<"SessionId">();
export type SessionId = z.infer<typeof SessionId>;

export const EntryId = z.string().min(1).brand<"EntryId">();
export type EntryId = z.infer<typeof EntryId>;

export const ApiError = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ApiError = z.infer<typeof ApiError>;

export const AuthEmail = z.string().trim().toLowerCase().pipe(z.email());
const Password = z.string().min(8).max(128);
export const AuthLinkToken = z.string().regex(/^[\w-]{43}$/);

export const SignInRequest = z.object({ email: AuthEmail, password: Password });
export const AcceptInviteRequest = z.object({
  name: z.string().trim().min(1),
  password: Password,
});
export const ResetPasswordRequest = z.object({ password: Password });

export const AuthTokenResponse = z.object({ token: z.string().min(1) });
export const InviteView = z.object({ email: z.email() });
export const MeView = InviteView.extend({ name: z.string() });

export const RunnerView = RunnerDescription.extend({
  id: RunnerId,
  online: z.boolean(),
  /** The scope the Runner reported on its latest connection; null before the first. */
  scope: PermissionScope.nullable(),
  /** Sandbox reported by the online Runner. Null while offline or outside root-write. */
  sandbox: RunnerSandbox.nullish(),
  approvalMode: ApprovalMode,
  /** Latest report on this connection. Null while offline or before discovery. */
  mcp: RunnerMcpView.nullable(),
  /** CLI-Anything commands on this connection, with account import status. */
  clis: RunnerCliViews,
});
export type RunnerView = z.infer<typeof RunnerView>;

export const UpdateRunnerRequest = z.object({ approvalMode: ApprovalMode });

export const ApproveDeviceRequest = z.object({ userCode: z.string().min(1) });
export const ApproveDeviceResponse = z.object({ runner: RunnerView });

/** The model key itself never leaves the Server; `keySet` says whether one is stored. */
export const ModelSettingsView = z.object({
  baseUrl: z.string().nullable(),
  model: z.string().nullable(),
  keySet: z.boolean(),
});
export type ModelSettingsView = z.infer<typeof ModelSettingsView>;

export const UpdateModelSettingsRequest = z.object({
  baseUrl: z.string().url(),
  model: z.string().min(1),
  /** Omit to keep the stored key. */
  apiKey: z.string().min(1).optional(),
});

/** Public web pages are fetched by the Server. */
export const WebFetchArgs = z.object({ url: z.string().url().max(8_192) });

/** A tool call exactly as the model produced it; `arguments` is raw JSON text. */
export const ModelToolCall = z.object({
  id: ToolCallId,
  name: z.string(),
  arguments: z.string(),
});
export type ModelToolCall = z.infer<typeof ModelToolCall>;

export const EntryBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), text: z.string() }),
  z.object({
    kind: z.literal("compaction"),
    through: EntryId,
    summary: z.string(),
  }),
  z.object({
    kind: z.literal("assistant"),
    text: z.string(),
    /** Provider reasoning that must be sent back with tool turns (DeepSeek). */
    reasoning: z.string().optional(),
    toolCalls: z.array(ModelToolCall),
  }),
  z.object({
    kind: z.literal("tool_result"),
    toolCallId: ToolCallId,
    runnerId: RunnerId.nullable(),
    result: ToolResult,
  }),
]);
export type EntryBody = z.infer<typeof EntryBody>;

/** One node of the session log tree. */
export const SessionEntry = z.object({
  id: EntryId,
  parentId: EntryId.nullable(),
  createdAt: z.string(),
  body: EntryBody,
});
export type SessionEntry = z.infer<typeof SessionEntry>;

export const SessionStatus = z.enum(["idle", "running"]);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const SessionSummary = z.object({
  id: SessionId,
  title: z.string(),
  updatedAt: z.string(),
  status: SessionStatus,
});
export type SessionSummary = z.infer<typeof SessionSummary>;

/** A tool call waiting on the user. */
export const PendingApproval = z.object({
  toolCallId: ToolCallId,
  runnerId: RunnerId,
  runnerName: z.string(),
  call: ToolCall,
  reason: z.string(),
});
export type PendingApproval = z.infer<typeof PendingApproval>;

export const SessionView = z.object({
  session: SessionSummary,
  /** The active branch, root first. */
  entries: z.array(SessionEntry),
  pendingApprovals: z.array(PendingApproval),
});
export type SessionView = z.infer<typeof SessionView>;

export const SendMessageRequest = z.object({ text: z.string().min(1) });
export const AnswerApprovalRequest = z.object({ granted: z.boolean() });

/** Pushed on GET /sessions/:id/events. Persisted state arrives as `entry`. */
export const SessionEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("entry"), entry: SessionEntry }),
  z.object({ type: z.literal("text_delta"), text: z.string() }),
  z.object({
    type: z.literal("tool_output"),
    toolCallId: ToolCallId,
    stream: OutputStream,
    chunk: z.string(),
  }),
  z.object({ type: z.literal("approval_requested"), approval: PendingApproval }),
  z.object({
    type: z.literal("approval_resolved"),
    toolCallId: ToolCallId,
    granted: z.boolean(),
  }),
  z.object({ type: z.literal("status"), status: SessionStatus }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;
