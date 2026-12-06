"use client";

import type { ModelSettingsView, RunnerView, SessionId } from "@prism/protocol";
import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, PanelLeft, Server, TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { clearToken } from "../lib/auth-token.ts";
import { SERVER_URL, useApi, useResource } from "../lib/use-api.ts";
import { clearDrafts, useDrafts } from "../lib/use-drafts.ts";
import { Chat, Composer } from "./chat.tsx";
import { GroupedSection } from "./grouped-section.tsx";
import { McpPanel } from "./mcp-panel.tsx";
import { PrismMark } from "./prism-mark.tsx";
import { RunnersPanel } from "./runners-panel.tsx";
import { SessionList } from "./session-list.tsx";
import { SettingsForm } from "./settings-panel.tsx";
import { SkillsPanel } from "./skills-panel.tsx";

type Panel = "sessions" | "runners" | "settings";

/** Runner online state has no push channel; the panel polls. */
const RUNNER_POLL_MS = 15_000;

/** At these widths the sidebars dock beside the chat; below, they open as drawers. */
const DOCK_SESSIONS = "(min-width: 64rem)";
const DOCK_RUNNERS = "(min-width: 80rem)";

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
  const topBar = useHeight<HTMLDivElement>();
  const [sessionsDocked, setSessionsDocked] = useStoredFlag("prism:dock-sessions");
  const [runnersDocked, setRunnersDocked] = useStoredFlag("prism:dock-runners");

  function toggleSessions(): void {
    if (window.matchMedia(DOCK_SESSIONS).matches) {
      setSessionsDocked((docked) => !docked);
    } else {
      setPanel("sessions");
      void reloadSessions();
    }
  }

  function toggleRunners(): void {
    if (window.matchMedia(DOCK_RUNNERS).matches) setRunnersDocked((docked) => !docked);
    else setPanel("runners");
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground lg:bg-chrome">
      <Drawer
        side="left"
        open={panel === "sessions"}
        docked={sessionsDocked}
        onClose={() => setPanel(null)}
      >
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

      {/* Desktop: a rounded card between the sidebars. The bar floats over the
          transcript, which scrolls underneath it. */}
      <main
        className={`relative flex min-w-0 flex-1 flex-col bg-background transition-[margin] duration-500 ease-ios lg:my-2 lg:mr-2 lg:overflow-hidden lg:rounded-[22px] lg:shadow-[0_0_0_0.5px_var(--border),0_6px_24px_-10px_rgb(0_0_0/0.15)] ${sessionsDocked ? "" : "lg:ml-2"} ${runnersDocked ? "xl:mr-0" : ""}`}
        style={{ "--top-bar": `${topBar.height}px` } as CSSProperties}
      >
        <div
          ref={topBar.ref}
          className="material absolute inset-x-0 top-0 z-10 border-b border-border pt-[env(safe-area-inset-top)]"
        >
          <header className="grid h-12 grid-cols-[minmax(0,1fr)_minmax(0,2.5fr)_minmax(0,1fr)] items-center px-2">
            <div className="flex">
              <button
                type="button"
                aria-label="会话"
                onClick={toggleSessions}
                className="flex size-10 items-center justify-center rounded-full text-accent transition-opacity active:opacity-50"
              >
                <PanelLeft className="size-[22px]" aria-hidden />
              </button>
            </div>
            <h1 className="truncate text-center text-[17px] font-semibold tracking-tight">
              {title}
            </h1>
            <div className="flex justify-end">
              <button
                type="button"
                aria-label={`Runner，${online} 个在线`}
                onClick={toggleRunners}
                className="flex h-8 items-center gap-1.5 rounded-full bg-surface px-3 transition-opacity active:opacity-60"
              >
                <span
                  aria-hidden
                  className={`size-2 rounded-full ${online > 0 ? "bg-success shadow-[0_0_6px_var(--success)]" : "bg-muted/50"}`}
                />
                <Server className="size-3.5 text-muted" aria-hidden />
                <span className="text-[13px] font-semibold tabular-nums">{online}</span>
              </button>
            </div>
          </header>

          <SetupNotices
            settings={settings.data}
            runners={runners.data}
            onSettings={() => setPanel("settings")}
            onRunners={() => setPanel("runners")}
          />
        </div>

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
            <div className="flex flex-1 animate-fade-in items-center justify-center pt-[var(--top-bar)]">
              <PrismMark className="size-16" />
            </div>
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

      <Drawer
        side="right"
        open={panel === "runners"}
        docked={runnersDocked}
        onClose={() => setPanel(null)}
      >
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
            <GroupedSection title="模型连接">
              <p
                className={`p-4 text-sm break-all ${settings.error ? "text-danger" : "text-muted"}`}
              >
                {settings.error ?? "加载中"}
              </p>
            </GroupedSection>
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
    <GroupedSection
      title="将当前网页带入 Prism"
      footer="把上方代码保存为浏览器书签的网址。"
    >
      <textarea
        aria-label="书签代码"
        className="block w-full resize-none rounded-2xl bg-transparent p-4 font-mono [field-sizing:content] text-[13px] leading-relaxed text-foreground outline-none"
        value={code}
        readOnly
        rows={4}
        onFocus={(event) => event.currentTarget.select()}
      />
    </GroupedSection>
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
    <div className="mx-auto flex max-w-3xl flex-col gap-2 px-3 pb-2.5">
      {notices.map((notice) => (
        <button
          key={notice.text}
          type="button"
          onClick={notice.onClick}
          className="flex items-center gap-2.5 rounded-xl bg-warning/12 px-3.5 py-2.5 text-left text-[15px] text-warning transition-opacity active:opacity-60"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{notice.text}</span>
          <span className="flex items-center font-semibold">
            {notice.action}
            <ChevronRight className="size-4" aria-hidden />
          </span>
        </button>
      ))}
    </div>
  );
}

const drawerSide = {
  // Phones: a floating card over the chat. Desktop: a column that folds away.
  left: {
    panel:
      "left-0 rounded-r-[22px] shadow-2xl lg:static lg:translate-x-0 lg:rounded-none lg:shadow-none",
    closed: "invisible -translate-x-full",
    docked: "lg:visible lg:w-72",
    undocked: "lg:invisible lg:w-0",
    content: "lg:w-72",
    backdrop: "lg:hidden",
  },
  right: {
    panel:
      "right-0 rounded-l-[22px] shadow-2xl xl:static xl:translate-x-0 xl:rounded-none xl:shadow-none",
    closed: "invisible translate-x-full",
    docked: "xl:visible xl:w-80",
    undocked: "xl:invisible xl:w-0",
    content: "xl:w-80",
    backdrop: "xl:hidden",
  },
} as const;

/** A remembered on/off choice, such as a docked sidebar; on until turned off. */
function useStoredFlag(key: string) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) !== "0";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value ? "1" : "0");
    } catch {
      // Storage blocked: the choice lasts until the page unloads.
    }
  }, [key, value]);
  return [value, setValue] as const;
}

/** Tracks an element's height, for content that scrolls under it. */
function useHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, height };
}

function Drawer({
  side,
  open,
  docked,
  onClose,
  children,
}: {
  side: keyof typeof drawerSide;
  /** Open as a drawer, below the docking width. */
  open: boolean;
  /** Shown as a column, at the docking width and above. */
  docked: boolean;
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
          className={`fixed inset-0 z-20 animate-fade-in bg-black/30 dark:bg-black/60 ${classes.backdrop}`}
        />
      )}
      <aside
        className={`elevated fixed inset-y-0 z-30 flex w-[85vw] max-w-80 shrink-0 overflow-hidden bg-grouped pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-[translate,visibility,width] duration-500 ease-ios ${classes.panel} ${open ? "visible translate-x-0" : classes.closed} ${docked ? classes.docked : classes.undocked}`}
      >
        {/* Fixed width, so the content slides instead of reflowing as the column folds. */}
        <div
          className={`flex h-full w-[85vw] max-w-80 shrink-0 flex-col ${classes.content}`}
        >
          {children}
        </div>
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
    // Phones: a page sheet from the bottom. Desktop: a centered card.
    <div
      onClick={onClose}
      className="fixed inset-0 z-40 flex animate-fade-in items-end justify-center bg-black/30 dark:bg-black/60 pt-[calc(env(safe-area-inset-top)+0.75rem)] lg:items-center lg:p-16"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className="elevated flex h-full min-h-0 w-full animate-sheet-up flex-col overflow-hidden rounded-t-[14px] bg-grouped shadow-2xl lg:h-auto lg:max-h-[calc(100dvh-8rem)] lg:max-w-lg lg:animate-pop-in lg:rounded-[22px]"
      >
        <div className="relative flex h-14 shrink-0 items-center justify-center px-4">
          <span
            aria-hidden
            className="absolute top-1.5 left-1/2 h-[5px] w-9 -translate-x-1/2 rounded-full bg-muted/40 lg:hidden"
          />
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="absolute right-4 text-[17px] font-semibold text-accent transition-opacity active:opacity-50"
          >
            完成
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-[max(2rem,env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>
  );
}
