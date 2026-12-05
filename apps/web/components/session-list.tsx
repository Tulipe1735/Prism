import type { SessionId, SessionSummary } from "@prism/protocol";
import { LogOut, Plus, Settings } from "lucide-react";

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
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3">
        <span className="font-semibold">Prism</span>
        <button
          type="button"
          onClick={onNew}
          className="flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium hover:bg-surface"
        >
          <Plus className="size-4" aria-hidden />
          新会话
        </button>
      </div>
      <nav aria-label="会话" className="min-h-0 flex-1 overflow-y-auto p-2">
        {error && <p className="px-2 py-1 text-sm break-all text-danger">{error}</p>}
        <ul className="flex flex-col gap-0.5">
          {sessions?.map((session) => (
            <li key={session.id}>
              <button
                type="button"
                onClick={() => onSelect(session.id)}
                aria-current={session.id === activeId ? "page" : undefined}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface aria-[current=page]:bg-surface"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {session.title || "新会话"}
                  </span>
                  <span className="block text-xs text-muted">
                    {updatedAt.format(new Date(session.updatedAt))}
                  </span>
                </span>
                {session.status === "running" && (
                  <span
                    aria-label="运行中"
                    className="size-2 shrink-0 animate-pulse rounded-full bg-accent"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex h-14 shrink-0 items-center gap-2 border-t border-border px-3">
        <span className="min-w-0 flex-1 truncate text-sm text-muted">{email}</span>
        <button
          type="button"
          onClick={onSignOut}
          aria-label="退出登录"
          title="退出登录"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-surface"
        >
          <LogOut className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onSettings}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm hover:bg-surface"
        >
          <Settings className="size-4" aria-hidden />
          设置
        </button>
      </div>
    </div>
  );
}
