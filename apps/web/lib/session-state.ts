import type {
  OutputStream,
  PendingApproval,
  RunnerId,
  SessionEntry,
  SessionEvent,
  SessionSummary,
  SessionView,
  ToolCallId,
  ToolResult,
} from "@prism/protocol";

export interface OutputChunk {
  stream: OutputStream;
  text: string;
}

export interface SessionState {
  session: SessionSummary;
  /** The active branch, root first. */
  entries: SessionEntry[];
  /** Assistant text streamed since the last persisted assistant entry. */
  streamingText: string;
  /** Live output of calls that have no result entry yet. */
  output: Partial<Record<ToolCallId, OutputChunk[]>>;
  pendingApprovals: PendingApproval[];
  /** Run errors since the user's last message. */
  errors: string[];
}

export function sessionStateFromView(view: SessionView): SessionState {
  return {
    session: view.session,
    entries: view.entries,
    streamingText: "",
    output: {},
    pendingApprovals: view.pendingApprovals,
    errors: [],
  };
}

/**
 * Applies one pushed event. Replaying an event the snapshot already holds is a
 * no-op, so events that arrive while the snapshot loads can be applied on top.
 */
export function reduceSessionEvent(
  state: SessionState,
  event: SessionEvent,
): SessionState {
  switch (event.type) {
    case "entry":
      return addEntry(state, event.entry);
    case "text_delta":
      return { ...state, streamingText: state.streamingText + event.text };
    case "tool_output": {
      if (findResult(state.entries, event.toolCallId)) return state;
      const chunks = state.output[event.toolCallId] ?? [];
      const last = chunks.at(-1);
      const next =
        last?.stream === event.stream
          ? [
              ...chunks.slice(0, -1),
              { stream: last.stream, text: last.text + event.chunk },
            ]
          : [...chunks, { stream: event.stream, text: event.chunk }];
      return { ...state, output: { ...state.output, [event.toolCallId]: next } };
    }
    case "approval_requested": {
      const id = event.approval.toolCallId;
      if (state.pendingApprovals.some((approval) => approval.toolCallId === id))
        return state;
      if (findResult(state.entries, id)) return state;
      return {
        ...state,
        pendingApprovals: [...state.pendingApprovals, event.approval],
      };
    }
    case "approval_resolved":
      return withoutApproval(state, event.toolCallId);
    case "status":
      return event.status === "idle"
        ? {
            ...state,
            session: { ...state.session, status: "idle" },
            // Nothing streams or waits once the run has stopped.
            streamingText: "",
            pendingApprovals: [],
          }
        : { ...state, session: { ...state.session, status: event.status } };
    case "error":
      return { ...state, errors: [...state.errors, event.message] };
  }
}

function addEntry(state: SessionState, entry: SessionEntry): SessionState {
  const index = state.entries.findIndex((existing) => existing.id === entry.id);
  const entries =
    index === -1
      ? [...state.entries, entry]
      : state.entries.map((existing, i) => (i === index ? entry : existing));
  const next = { ...state, entries };
  switch (entry.body.kind) {
    case "compaction":
      return next;
    case "user":
      return { ...next, errors: [] };
    case "assistant":
      return { ...next, streamingText: "" };
    case "tool_result": {
      const { [entry.body.toolCallId]: _finished, ...output } = state.output;
      return withoutApproval({ ...next, output }, entry.body.toolCallId);
    }
  }
}

function withoutApproval(state: SessionState, id: ToolCallId): SessionState {
  if (!state.pendingApprovals.some((approval) => approval.toolCallId === id))
    return state;
  return {
    ...state,
    pendingApprovals: state.pendingApprovals.filter(
      (approval) => approval.toolCallId !== id,
    ),
  };
}

interface FinishedCall {
  result: ToolResult;
  runnerId: RunnerId | null;
}

function findResult(entries: SessionEntry[], id: ToolCallId): FinishedCall | undefined {
  for (const entry of entries) {
    if (entry.body.kind === "tool_result" && entry.body.toolCallId === id)
      return entry.body;
  }
  return undefined;
}

/** Where one tool call stands, derived from the state; components render this. */
export type ToolCallPhase =
  | { phase: "done"; result: ToolResult; runnerId: RunnerId | null }
  | { phase: "awaiting_approval"; approval: PendingApproval }
  | { phase: "running"; output: OutputChunk[] }
  /** The run stopped before this call produced a result. */
  | { phase: "interrupted"; output: OutputChunk[] };

export function toolCallPhase(state: SessionState, id: ToolCallId): ToolCallPhase {
  const finished = findResult(state.entries, id);
  if (finished)
    return { phase: "done", result: finished.result, runnerId: finished.runnerId };
  const approval = state.pendingApprovals.find((pending) => pending.toolCallId === id);
  if (approval) return { phase: "awaiting_approval", approval };
  const output = state.output[id] ?? [];
  return state.session.status === "running"
    ? { phase: "running", output }
    : { phase: "interrupted", output };
}
