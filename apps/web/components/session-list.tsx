import type { SessionId, SessionSummary } from "@prism/protocol";
import { LogOut, Settings, SquarePen } from "lucide-react";
import { PrismMark } from "./prism-mark.tsx";

const updatedAt = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function SessionList({
  sessions,
  error,
  activeId,
  onSelect,
  onNew,
  onSettings,
  email,
  onSignOut,
}: {
  sessions: SessionSummary[] | null;
  error: string | null;
  activeId: SessionId | null;
  onSelect: (id: SessionId) => void;
  onNew: () => void;
  onSettings: () => void;
  email: string | null;
  onSignOut: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
        <PrismMark className="size-8" />
        <span className="flex-1 text-[22px] font-bold tracking-tight">Prism</span>
        <button
          type="button"
          onClick={onNew}
          aria-label="新会话"
          title="新会话"
          className="flex size-9 items-center justify-center rounded-full text-accent transition-opacity active:opacity-50"
        >
          <SquarePen className="size-[22px]" aria-hidden />
        </button>
      </div>
      <nav aria-label="会话" className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
        {error && <p className="px-2 py-1 text-sm break-all text-danger">{error}</p>}
        <ul className="flex flex-col gap-0.5">
          {sessions?.map((session) => (
            <li key={session.id}>
              <button
                type="button"
                onClick={() => onSelect(session.id)}
                aria-current={session.id === activeId ? "page" : undefined}
                className="group flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left transition-colors [&:not([aria-current])]:hover:bg-surface [&:not([aria-current])]:active:bg-surface aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">
                    {session.title || "新会话"}
                  </span>
                  <span className="block text-xs text-muted tabular-nums group-aria-[current=page]:text-accent-foreground/75">
                    {updatedAt.format(new Date(session.updatedAt))}
                  </span>
                </span>
                {session.status === "running" && (
                  <span
                    aria-label="运行中"
                    className="size-2 shrink-0 animate-pulse rounded-full bg-accent group-aria-[current=page]:bg-accent-foreground"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex shrink-0 items-center gap-1 border-t border-border px-3 py-2.5">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(180deg,#a1a1a6,#8e8e93)] text-sm font-semibold text-white uppercase"
        >
          {email?.[0] ?? ""}
        </span>
        <span className="ml-1.5 min-w-0 flex-1 truncate text-[13px] text-muted">
          {email}
        </span>
        <button
          type="button"
          onClick={onSignOut}
          aria-label="退出登录"
          title="退出登录"
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-opacity active:opacity-50"
        >
          <LogOut className="size-[18px]" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onSettings}
          aria-label="设置"
          title="设置"
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-accent transition-opacity active:opacity-50"
        >
          <Settings className="size-5" aria-hidden />
        </button>
      </div>
    </div>
  );
}
