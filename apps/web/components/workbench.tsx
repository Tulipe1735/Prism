"use client";

import type { ModelSettingsView, RunnerView, SessionId } from "@prism/protocol";
import type { ReactNode } from "react";
import { Menu, Server, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearToken } from "../lib/auth-token.ts";
import { SERVER_URL, useApi, useResource } from "../lib/use-api.ts";
import { clearDrafts, useDrafts } from "../lib/use-drafts.ts";
import { Chat, Composer } from "./chat.tsx";
import { McpPanel } from "./mcp-panel.tsx";
import { RunnersPanel } from "./runners-panel.tsx";
import { SessionList } from "./session-list.tsx";
import { SettingsForm } from "./settings-panel.tsx";
import { SkillsPanel } from "./skills-panel.tsx";

type Panel = "sessions" | "runners" | "settings";

/** Runner online state has no push channel; the panel polls. */
const RUNNER_POLL_MS = 15_000;

/** The draft key for a conversation whose session is created on first send. */
const NEW_SESSION = "new";

export function Workbench({ sourceUrl }: { sourceUrl?: string } = {}) {
  if (!SERVER_URL) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6 text-sm text-danger">
        未配置 NEXT_PUBLIC_PRISM_SERVER_URL
      </main>
    );
  }
  return <ConfiguredWorkbench sourceUrl={sourceUrl} />;
}

function ConfiguredWorkbench({ sourceUrl }: { sourceUrl: string | undefined }) {
  const api = useApi();
  const sessions = useResource(api.listSessions);
  const runners = useResource(api.listRunners);
  const settings = useResource(api.getModelSettings);
  const me = useResource(api.me);
  const [drafts, setDraft] = useDrafts();
  const [activeId, setActiveId] = useState<SessionId | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [useSourceDraft, setUseSourceDraft] = useState(sourceUrl !== undefined);
  const chosen = useRef(sourceUrl !== undefined);
  const draftKey =
    sourceUrl === undefined ? NEW_SESSION : `${NEW_SESSION}:${sourceUrl}`;

  // Open the latest session once, unless the user already picked something.
  useEffect(() => {
    if (!chosen.current && sessions.data) {
      chosen.current = true;
      setActiveId(sessions.data[0]?.id ?? null);
    }
  }, [sessions.data]);

  const reloadRunners = runners.reload;
  useEffect(() => {
    const timer = setInterval(() => void reloadRunners(), RUNNER_POLL_MS);
    return () => clearInterval(timer);
  }, [reloadRunners]);

  useEffect(() => {
    if (!panel) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setPanel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  const runnerNames = useMemo(
    () =>
      new Map((runners.data ?? []).map((runner) => [runner.id as string, runner.name])),
    [runners.data],
  );
  const online = runners.data?.filter((runner) => runner.online).length ?? 0;
  const title = activeId
    ? sessions.data?.find((session) => session.id === activeId)?.title || "新会话"
    : "新会话";

  async function signOut(): Promise<void> {
    // Sign out locally even when the Server cannot be reached.
    await api.signOut().catch(() => {});
    clearToken();
    clearDrafts();
    location.replace("/sign-in");
  }

  function select(id: SessionId | null): void {
    chosen.current = true;
    setActiveId(id);
    setPanel(null);
  }

  async function startSession(text: string): Promise<void> {
    const session = await api.createSession();
    await api.sendMessage(session.id, text);
    sessions.update((list) => [session, ...(list ?? [])]);
    select(session.id);
  }

  const reloadSessions = sessions.reload;
  const onRunEnd = useCallback(() => void reloadSessions(), [reloadSessions]);

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <Drawer side="left" open={panel === "sessions"} onClose={() => setPanel(null)}>
        <SessionList
          sessions={sessions.data}
          error={sessions.error}
          activeId={activeId}
          onSelect={select}
          onNew={() => select(null)}
          onSettings={() => setPanel("settings")}
          email={me.data?.email ?? null}
          onSignOut={() => void signOut()}
        />
      </Drawer>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
          <button
            type="button"
            aria-label="会话"
            onClick={() => {
              setPanel("sessions");
              void reloadSessions();
            }}
            className="flex size-9 items-center justify-center rounded-lg hover:bg-surface lg:hidden"
          >
            <Menu className="size-5" aria-hidden />
          </button>
          <h1 className="min-w-0 flex-1 truncate px-2 text-sm font-medium">{title}</h1>
          <button
            type="button"
            aria-label={`Runner，${online} 个在线`}
            onClick={() => setPanel("runners")}
            className="flex h-9 items-center gap-1.5 rounded-lg px-2 hover:bg-surface xl:hidden"
          >
            <span
              aria-hidden
              className={`size-2 rounded-full ${online > 0 ? "bg-success" : "bg-muted/50"}`}
            />
            <Server className="size-4" aria-hidden />
            <span className="text-sm tabular-nums">{online}</span>
          </button>
        </header>

        <SetupNotices
          settings={settings.data}
          runners={runners.data}
          onSettings={() => setPanel("settings")}
          onRunners={() => setPanel("runners")}
        />

        {activeId ? (
          <Chat
            key={activeId}
            api={api}
            sessionId={activeId}
            draft={drafts[activeId] ?? ""}
            onDraft={(text) => setDraft(activeId, text)}
            runnerNames={runnerNames}
            onRunEnd={onRunEnd}
          />
        ) : (
          <>
            <div className="flex-1" />
            <Composer
              draft={
                drafts[draftKey] ??
                (useSourceDraft ? `请阅读这个页面：${sourceUrl}` : "")
              }
              onDraft={(text) => {
                setUseSourceDraft(false);
                setDraft(draftKey, text);
              }}
              running={false}
              onSend={startSession}
            />
          </>
        )}
      </main>

      <Drawer side="right" open={panel === "runners"} onClose={() => setPanel(null)}>
        <RunnersPanel
          api={api}
          runners={runners.data}
          error={runners.error}
          serverUrl={SERVER_URL}
          onUpdated={(updated) =>
            runners.update((list) =>
              (list ?? []).map((runner) =>
                runner.id === updated.id ? updated : runner,
              ),
            )
          }
          onRevoked={(id) =>
            runners.update((list) => (list ?? []).filter((runner) => runner.id !== id))
          }
          onSkillImported={reloadRunners}
        />
      </Drawer>

      {panel === "settings" && (
        <Sheet title="设置" onClose={() => setPanel(null)}>
          {settings.data ? (
            <SettingsForm
              api={api}
              initial={settings.data}
              onSaved={(saved) => settings.update(() => saved)}
            />
          ) : (
            <p className="p-4 text-sm break-all text-danger">
              {settings.error ?? "加载中"}
            </p>
          )}
          <Bookmarklet />
          <SkillsPanel api={api} onRunnerSkillDeleted={reloadRunners} />
          <McpPanel api={api} />
        </Sheet>
      )}
    </div>
  );
}

function Bookmarklet() {
  const [code, setCode] = useState("");
  useEffect(() => {
    const entry = JSON.stringify(new URL("/new?url=", window.location.origin).href);
    setCode(
      `javascript:void(window.open(${entry}+encodeURIComponent(location.href),"_blank","noopener"))`,
    );
  }, []);
  return (
    <label className="block border-t border-border p-4 text-sm">
      将当前网页带入 Prism
      <span className="mt-1 block text-muted">把下方代码保存为浏览器书签的网址。</span>
      <textarea
        className="mt-2 w-full rounded-lg border border-border bg-background p-2 font-mono text-sm"
        value={code}
        readOnly
        rows={3}
        onFocus={(event) => event.currentTarget.select()}
      />
    </label>
  );
}

/** What blocks the first run: no model, no Runner, or every Runner offline. */
function SetupNotices({
  settings,
  runners,
  onSettings,
  onRunners,
}: {
  settings: ModelSettingsView | null;
  runners: RunnerView[] | null;
  onSettings: () => void;
  onRunners: () => void;
}) {
  const notices: Array<{ text: string; action: string; onClick: () => void }> = [];
  if (settings && (!settings.keySet || !settings.baseUrl || !settings.model)) {
    notices.push({ text: "尚未设置模型", action: "去设置", onClick: onSettings });
  }
  if (runners?.length === 0) {
    notices.push({ text: "还没有 Runner", action: "添加", onClick: onRunners });
  } else if (runners && !runners.some((runner) => runner.online)) {
    notices.push({ text: "Runner 全部离线", action: "查看", onClick: onRunners });
  }
  if (notices.length === 0) return null;
  return (
    <div className="flex shrink-0 flex-col border-b border-border">
      {notices.map((notice) => (
        <button
          key={notice.text}
          type="button"
          onClick={notice.onClick}
          className="flex items-center justify-between bg-warning/10 px-4 py-2 text-left text-sm text-warning"
        >
          {notice.text}
          <span className="font-medium">{notice.action}</span>
        </button>
      ))}
    </div>
  );
}

const drawerSide = {
  // Phones: a drawer over the chat. Desktop: a fixed column.
  left: {
    panel: "left-0 border-r lg:static lg:visible lg:w-72 lg:translate-x-0",
    closed: "invisible -translate-x-full",
    backdrop: "lg:hidden",
  },
  right: {
    panel: "right-0 border-l xl:static xl:visible xl:w-80 xl:translate-x-0",
    closed: "invisible translate-x-full",
    backdrop: "xl:hidden",
  },
} as const;

function Drawer({
  side,
  open,
  onClose,
  children,
}: {
  side: keyof typeof drawerSide;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const classes = drawerSide[side];
  return (
    <>
      {open && (
        <div
          aria-hidden
          onClick={onClose}
          className={`fixed inset-0 z-20 bg-black/40 ${classes.backdrop}`}
        />
      )}
      <aside
        className={`fixed inset-y-0 z-30 flex w-[85vw] max-w-80 shrink-0 flex-col border-border bg-background transition-[translate,visibility] duration-200 ${classes.panel} ${open ? "visible translate-x-0" : classes.closed}`}
      >
        {children}
      </aside>
    </>
  );
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-40 flex justify-center bg-black/40 lg:items-start lg:p-16"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className="flex min-h-0 w-full flex-col bg-background lg:max-h-[calc(100dvh-8rem)] lg:max-w-md lg:rounded-xl lg:border lg:border-border lg:shadow-xl"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3">
          <h2 className="font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-lg hover:bg-surface"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
