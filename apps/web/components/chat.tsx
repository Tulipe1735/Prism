import type { PendingApproval, SessionEntry, SessionId } from "@prism/protocol";
import type { ApiClient } from "../lib/api.ts";
import type { SessionState } from "../lib/session-state.ts";
import { ArrowUp, LoaderCircle, RefreshCw, Square } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { errorMessage } from "../lib/api.ts";
import { toolCallPhase } from "../lib/session-state.ts";
import { type Connection, useSessionStream } from "../lib/use-session-stream.ts";
import { ApprovalCard } from "./approval-card.tsx";
import { ToolCallView } from "./tool-call.tsx";

export function Chat({
  api,
  sessionId,
  draft,
  onDraft,
  runnerNames,
  onRunEnd,
}: {
  api: ApiClient;
  sessionId: SessionId;
  draft: string;
  onDraft: (text: string) => void;
  runnerNames: ReadonlyMap<string, string>;
  /** The run stopped; titles and statuses in the session list may have changed. */
  onRunEnd: () => void;
}) {
  const { state, connection, reconnect } = useSessionStream(api, sessionId);
  const scroll = useStickToBottom(state);
  const status = state?.session.status;

  useEffect(() => {
    if (status === "idle") onRunEnd();
  }, [status, onRunEnd]);

  return (
    <>
      <div
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 pt-[calc(var(--top-bar,0px)+1rem)] pb-4">
          {state ? (
            <Transcript api={api} state={state} runnerNames={runnerNames} />
          ) : (
            connection.state !== "failed" && <Spinner label="加载中" />
          )}
        </div>
      </div>
      <ConnectionNotice connection={connection} onReconnect={reconnect} />
      <Composer
        draft={draft}
        onDraft={onDraft}
        running={status === "running"}
        disabled={!state}
        onSend={(text) => api.sendMessage(sessionId, text)}
        onCancel={() => api.cancel(sessionId)}
      />
    </>
  );
}

function Transcript({
  api,
  state,
  runnerNames,
}: {
  api: ApiClient;
  state: SessionState;
  runnerNames: ReadonlyMap<string, string>;
}) {
  const running = state.session.status === "running";
  return (
    <>
      {state.entries.map((entry) => (
        <EntryView
          key={entry.id}
          entry={entry}
          state={state}
          runnerNames={runnerNames}
        />
      ))}
      {state.streamingText && <Markdown text={state.streamingText} />}
      {running && !state.streamingText && state.pendingApprovals.length === 0 && (
        <Typing />
      )}
      {state.errors.map((message, index) => (
        <p
          key={index}
          role="alert"
          className="rounded-2xl bg-danger/10 px-4 py-3 text-sm break-all text-danger"
        >
          {message}
        </p>
      ))}
      {state.pendingApprovals.map((approval) => (
        <AnswerableApproval
          key={approval.toolCallId}
          api={api}
          sessionId={state.session.id}
          approval={approval}
        />
      ))}
    </>
  );
}

function EntryView({
  entry,
  state,
  runnerNames,
}: {
  entry: SessionEntry;
  state: SessionState;
  runnerNames: ReadonlyMap<string, string>;
}) {
  const { body } = entry;
  switch (body.kind) {
    case "compaction":
      return (
        <p className="self-center rounded-full bg-surface px-3 py-1 text-xs text-muted">
          会话上下文已压缩
        </p>
      );
    case "user":
      return (
        <p className="max-w-[80%] animate-pop-in self-end rounded-[20px] rounded-br-md bg-accent px-3.5 py-2 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-accent-foreground">
          {body.text}
        </p>
      );
    case "assistant":
      return (
        <div className="flex min-w-0 flex-col gap-2">
          {body.text && <Markdown text={body.text} />}
          {body.toolCalls.map((call) => (
            <ToolCallView
              key={call.id}
              call={call}
              phase={toolCallPhase(state, call.id)}
              runnerNames={runnerNames}
            />
          ))}
        </div>
      );
    case "tool_result":
      // Shown with the call it answers.
      return null;
  }
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown min-w-0">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}

function AnswerableApproval({
  api,
  sessionId,
  approval,
}: {
  api: ApiClient;
  sessionId: SessionId;
  approval: PendingApproval;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function answer(granted: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      // The card leaves when approval_resolved arrives; until then it stays busy.
      await api.answerApproval(sessionId, approval.toolCallId, granted);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }
  return (
    <ApprovalCard approval={approval} busy={busy} error={error} onAnswer={answer} />
  );
}

function ConnectionNotice({
  connection,
  onReconnect,
}: {
  connection: Connection;
  onReconnect: () => void;
}) {
  if (connection.state === "reconnecting") {
    return (
      <p className="mx-auto mb-1 flex max-w-[calc(100%-1.5rem)] animate-fade-in items-center gap-2 rounded-full bg-warning/12 px-3.5 py-1.5 text-[13px] text-warning">
        <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden />
        <span className="min-w-0 break-all">
          连接中断，正在重连 · {connection.message}
        </span>
      </p>
    );
  }
  if (connection.state === "failed") {
    return (
      <div className="mx-3 mb-1 flex animate-fade-in items-center gap-2 rounded-2xl bg-danger/10 py-1.5 pr-1.5 pl-4 text-[13px] text-danger sm:mx-auto sm:w-full sm:max-w-3xl">
        <span className="min-w-0 flex-1 break-all">{connection.message}</span>
        <button
          type="button"
          onClick={onReconnect}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-danger px-3 font-semibold text-white transition-opacity active:opacity-70"
        >
          <RefreshCw className="size-4" aria-hidden />
          重新连接
        </button>
      </div>
    );
  }
  return null;
}

export function Composer({
  draft,
  onDraft,
  running,
  disabled = false,
  onSend,
  onCancel,
}: {
  draft: string;
  onDraft: (text: string) => void;
  running: boolean;
  disabled?: boolean;
  onSend: (text: string) => Promise<void>;
  onCancel?: () => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = draft.trim();

  async function act(action: () => Promise<void>): Promise<void> {
    setSending(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSending(false);
    }
  }

  function send(): void {
    if (!text || running || sending || disabled) return;
    void act(async () => {
      await onSend(text);
      onDraft("");
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    // Enter sends on a keyboard; on touch it is a newline. Never while an IME composes.
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      window.matchMedia("(pointer: fine)").matches
    ) {
      event.preventDefault();
      send();
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      {error && (
        <p className="mx-auto mb-2 max-w-3xl px-2 text-sm break-all text-danger">
          {error}
        </p>
      )}
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-[24px] bg-card py-1.5 pr-1.5 pl-4 shadow-[0_0_0_0.5px_var(--border),0_10px_30px_-12px_rgb(0_0_0/0.22)] transition-shadow focus-within:shadow-[0_0_0_1.5px_var(--accent),0_10px_30px_-12px_rgb(0_0_0/0.22)] dark:shadow-[0_0_0_0.5px_var(--border)]">
        <textarea
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder="给 Prism 发消息"
          aria-label="消息"
          className="max-h-48 min-h-9 flex-1 resize-none bg-transparent py-1.5 text-base outline-none placeholder:text-muted/80 [field-sizing:content] focus-visible:outline-none"
        />
        {running && onCancel ? (
          <button
            type="button"
            aria-label="停止"
            disabled={sending}
            onClick={() => void act(onCancel)}
            className="flex size-9 shrink-0 animate-pop-in items-center justify-center rounded-full bg-foreground text-background transition-transform active:scale-90 disabled:opacity-40"
          >
            <Square className="size-3 rounded-[2px] fill-current" aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="发送"
            disabled={!text || running || sending || disabled}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-[transform,background-color] active:scale-90 disabled:bg-surface disabled:text-muted"
          >
            <ArrowUp className="size-5" strokeWidth={2.5} aria-hidden />
          </button>
        )}
      </div>
    </form>
  );
}

function Spinner({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 self-center text-sm text-muted">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      {label}
    </p>
  );
}

/** The assistant is working: a typing bubble, as in Messages. */
function Typing() {
  return (
    <p
      role="status"
      aria-label="思考中"
      className="flex w-fit animate-pop-in items-center gap-1 rounded-[20px] rounded-bl-md bg-surface px-4 py-3"
    >
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          aria-hidden
          style={{ animationDelay: `${delay}ms` }}
          className="size-2 animate-typing rounded-full bg-muted"
        />
      ))}
    </p>
  );
}

/** Keeps the newest content in view unless the reader scrolled up. */
function useStickToBottom(content: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    if (atBottom.current && ref.current)
      ref.current.scrollTop = ref.current.scrollHeight;
  }, [content]);
  return {
    ref,
    onScroll: () => {
      const element = ref.current;
      if (element) {
        atBottom.current =
          element.scrollHeight - element.scrollTop - element.clientHeight < 80;
      }
    },
  };
}
