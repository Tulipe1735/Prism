import type { z } from "zod";
import {
  type AcceptInviteRequest,
  type AddMcpConnection,
  ApiError,
  type ApprovalMode,
  ApproveDeviceResponse,
  AuthTokenResponse,
  DiscoverSkillsResponse,
  type FinishMcpOAuth,
  type InstallSkillsRequest,
  InviteView,
  McpConnection,
  McpToolNames,
  MeView,
  ModelSettingsView,
  type RunnerId,
  RunnerView,
  SessionEvent,
  type SessionId,
  SessionSummary,
  SessionView,
  SkillView,
  StartMcpOAuth,
  type ToolCallId,
  type UpdateModelSettingsRequest,
} from "@prism/protocol";

/** Every failed call. `status` is 0 when the request never reached the Server. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "未知错误";
}

export interface ApiClientOptions {
  baseUrl: string;
  /** The signed-in user's session token; sent as `Authorization: Bearer`. */
  getToken: () => Promise<string | null>;
  /** The Server rejected the token that was sent: it expired or was revoked. */
  onUnauthorized?: () => void;
  fetch?: typeof fetch;
}

export interface EventStreamHandlers {
  signal: AbortSignal;
  /**
   * Awaited after every (re)connect, before any event is read. Load the session
   * snapshot here: events sent meanwhile wait in the stream and replay on top of it.
   */
  onOpen: () => Promise<void>;
  onEvent: (event: SessionEvent) => void;
  /** The stream dropped and will reconnect after a delay. */
  onRetry?: (error: ApiRequestError) => void;
  retryDelayMs?: (attempt: number) => number;
}

/** One method per route in `@prism/protocol`'s api.ts. */
export interface ApiClient {
  /** Resolves to the new session token. */
  signIn: (email: string, password: string) => Promise<string>;
  signOut: () => Promise<void>;
  me: () => Promise<MeView>;
  getInvite: (token: string) => Promise<InviteView>;
  /** Resolves to the new account's session token. */
  acceptInvite: (
    token: string,
    request: z.input<typeof AcceptInviteRequest>,
  ) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<void>;
  listMcp: () => Promise<McpConnection[]>;
  addMcp: (request: AddMcpConnection) => Promise<McpConnection>;
  authorizeMcp: (id: string) => Promise<{ authorizationUrl: string }>;
  completeMcp: (request: z.input<typeof FinishMcpOAuth>) => Promise<void>;
  checkMcp: (id: string) => Promise<string[]>;
  deleteMcp: (id: string) => Promise<void>;
  listSkills: () => Promise<SkillView[]>;
  discoverSkills: (source: string) => Promise<DiscoverSkillsResponse>;
  installSkills: (
    request: z.input<typeof InstallSkillsRequest>,
  ) => Promise<SkillView[]>;
  setSkillEnabled: (id: string, enabled: boolean) => Promise<SkillView>;
  refreshSkill: (id: string) => Promise<SkillView>;
  deleteSkill: (id: string) => Promise<void>;
  listRunners: () => Promise<RunnerView[]>;
  importRunnerSkill: (id: RunnerId, name: string) => Promise<SkillView>;
  setApprovalMode: (id: RunnerId, approvalMode: ApprovalMode) => Promise<RunnerView>;
  revokeRunner: (id: RunnerId) => Promise<void>;
  approveDevice: (userCode: string) => Promise<ApproveDeviceResponse>;
  getModelSettings: () => Promise<ModelSettingsView>;
  updateModelSettings: (
    request: z.input<typeof UpdateModelSettingsRequest>,
  ) => Promise<ModelSettingsView>;
  listSessions: () => Promise<SessionSummary[]>;
  createSession: () => Promise<SessionSummary>;
  getSession: (id: SessionId) => Promise<SessionView>;
  sendMessage: (id: SessionId, text: string) => Promise<void>;
  answerApproval: (
    id: SessionId,
    callId: ToolCallId,
    granted: boolean,
  ) => Promise<void>;
  cancel: (id: SessionId) => Promise<void>;
  /** Resolves once `signal` aborts; rejects when the stream cannot recover. */
  streamSessionEvents: (id: SessionId, handlers: EventStreamHandlers) => Promise<void>;
}

type ApproveDeviceResponse = z.output<typeof ApproveDeviceResponse>;
type InviteView = z.output<typeof InviteView>;
type MeView = z.output<typeof MeView>;

const RunnerList = RunnerView.array();
const SessionList = SessionSummary.array();

export function createApiClient({
  baseUrl,
  getToken,
  onUnauthorized,
  fetch: fetchImpl = fetch,
}: ApiClientOptions): ApiClient {
  const root = baseUrl.replace(/\/+$/, "");

  async function call(
    method: string,
    path: string,
    init: { body?: unknown; signal?: AbortSignal; accept?: string } = {},
  ): Promise<Response> {
    const token = await getToken();
    const headers: Record<string, string> = {
      Accept: init.accept ?? "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetchImpl(`${root}${path}`, {
        method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: init.signal,
        cache: "no-store",
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new ApiRequestError(0, "network", "无法连接服务端");
    }
    if (response.status === 401 && token) onUnauthorized?.();
    if (!response.ok) throw await errorFrom(response);
    return response;
  }

  async function json<S extends z.ZodType>(
    schema: S,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<z.output<S>> {
    const response = await call(method, path, { body });
    const parsed = schema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new ApiRequestError(
        response.status,
        "invalid_response",
        `服务端响应不符合协议：${method} ${path}`,
      );
    }
    return parsed.data;
  }

  async function send(method: string, path: string, body?: unknown): Promise<void> {
    await call(method, path, { body });
  }

  async function streamSessionEvents(
    id: SessionId,
    {
      signal,
      onOpen,
      onEvent,
      onRetry,
      retryDelayMs = (attempt) => Math.min(1000 * 2 ** attempt, 15_000),
    }: EventStreamHandlers,
  ): Promise<void> {
    let attempt = 0;
    while (!signal.aborted) {
      try {
        const response = await call(
          "GET",
          `/sessions/${encodeURIComponent(id)}/events`,
          {
            signal,
            accept: "text/event-stream",
          },
        );
        if (!response.body) {
          throw new ApiRequestError(
            response.status,
            "invalid_response",
            "事件流没有内容",
          );
        }
        await onOpen();
        attempt = 0;
        for await (const data of serverSentData(response.body))
          onEvent(parseEvent(data));
        throw new ApiRequestError(0, "stream_closed", "事件流已断开");
      } catch (error) {
        if (signal.aborted) return;
        const failure =
          error instanceof ApiRequestError
            ? error
            : new ApiRequestError(0, "network", "与服务端的连接中断");
        if (!isRetryable(failure)) throw failure;
        onRetry?.(failure);
        await delay(retryDelayMs(attempt++), signal);
      }
    }
  }

  const session = (id: SessionId): string => `/sessions/${encodeURIComponent(id)}`;
  const runner = (id: RunnerId): string => `/runners/${encodeURIComponent(id)}`;

  const link = (kind: string, token: string): string =>
    `/${kind}/${encodeURIComponent(token)}`;

  return {
    signIn: async (email, password) =>
      (await json(AuthTokenResponse, "POST", "/auth/sign-in", { email, password }))
        .token,
    signOut: () => send("POST", "/auth/sign-out"),
    me: () => json(MeView, "GET", "/me"),
    getInvite: (token) => json(InviteView, "GET", link("invites", token)),
    acceptInvite: async (token, body) =>
      (await json(AuthTokenResponse, "POST", link("invites", token), body)).token,
    resetPassword: (token, password) =>
      send("POST", link("password-resets", token), { password }),
    listMcp: () => json(McpConnection.array(), "GET", "/mcp"),
    addMcp: (body) => json(McpConnection, "POST", "/mcp", body),
    authorizeMcp: (id) =>
      json(StartMcpOAuth, "POST", `/mcp/${encodeURIComponent(id)}/authorize`),
    completeMcp: (body) => send("POST", "/mcp/complete", body),
    checkMcp: (id) =>
      json(McpToolNames, "POST", `/mcp/${encodeURIComponent(id)}/check`),
    deleteMcp: (id) => send("DELETE", `/mcp/${encodeURIComponent(id)}`),
    listSkills: () => json(SkillView.array(), "GET", "/skills"),
    discoverSkills: (source) =>
      json(DiscoverSkillsResponse, "POST", "/skills/discover", { source }),
    installSkills: (body) => json(SkillView.array(), "POST", "/skills", body),
    setSkillEnabled: (id, enabled) =>
      json(SkillView, "PATCH", `/skills/${encodeURIComponent(id)}`, { enabled }),
    refreshSkill: (id) =>
      json(SkillView, "POST", `/skills/${encodeURIComponent(id)}/refresh`),
    deleteSkill: (id) => send("DELETE", `/skills/${encodeURIComponent(id)}`),
    listRunners: () => json(RunnerList, "GET", "/runners"),
    importRunnerSkill: (id, name) =>
      json(
        SkillView,
        "POST",
        `${runner(id)}/cli-anything/${encodeURIComponent(name)}/import`,
      ),
    setApprovalMode: (id: RunnerId, approvalMode: ApprovalMode) =>
      json(RunnerView, "PATCH", runner(id), { approvalMode }),
    revokeRunner: (id: RunnerId) => send("DELETE", runner(id)),
    approveDevice: (userCode: string) =>
      json(ApproveDeviceResponse, "POST", "/device/approve", { userCode }),
    getModelSettings: () => json(ModelSettingsView, "GET", "/settings/model"),
    updateModelSettings: (request: z.input<typeof UpdateModelSettingsRequest>) =>
      json(ModelSettingsView, "PUT", "/settings/model", request),
    listSessions: () => json(SessionList, "GET", "/sessions"),
    createSession: () => json(SessionSummary, "POST", "/sessions"),
    getSession: (id: SessionId) => json(SessionView, "GET", session(id)),
    sendMessage: (id: SessionId, text: string) =>
      send("POST", `${session(id)}/messages`, { text }),
    answerApproval: (id: SessionId, callId: ToolCallId, granted: boolean) =>
      send("POST", `${session(id)}/approvals/${encodeURIComponent(callId)}`, {
        granted,
      }),
    cancel: (id: SessionId) => send("POST", `${session(id)}/cancel`),
    streamSessionEvents,
  };
}

async function errorFrom(response: Response): Promise<ApiRequestError> {
  const body = ApiError.safeParse(await response.json().catch(() => undefined));
  return body.success
    ? new ApiRequestError(
        response.status,
        body.data.error.code,
        body.data.error.message,
      )
    : new ApiRequestError(
        response.status,
        "http_error",
        `服务端返回 ${response.status}`,
      );
}

/** Dropped connections and Server faults heal on retry; a 4xx or a bad event does not. */
function isRetryable(error: ApiRequestError): boolean {
  return error.status === 0 || error.status >= 500;
}

function parseEvent(data: string): SessionEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    raw = undefined;
  }
  const parsed = SessionEvent.safeParse(raw);
  if (!parsed.success) {
    throw new ApiRequestError(200, "invalid_event", "收到不符合协议的会话事件");
  }
  return parsed.data;
}

/** Yields the `data` of each server-sent event; reads may split lines and characters. */
async function* serverSentData(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let data: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
        if (line === "") {
          if (data.length > 0) yield data.join("\n");
          data = [];
        } else if (line.startsWith("data:")) {
          data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}
