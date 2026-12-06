import type { PendingApproval } from "@prism/protocol";
import { ShieldAlert } from "lucide-react";
import { callDirectory, CallPlace, CallTarget } from "./tool-call.tsx";

export function ApprovalCard({
  approval,
  busy,
  error,
  onAnswer,
}: {
  approval: PendingApproval;
  /** An answer is on its way; both buttons wait. */
  busy: boolean;
  error: string | null;
  onAnswer: (granted: boolean) => void;
}) {
  return (
    <section
      aria-label="待审批"
      className="animate-pop-in overflow-hidden rounded-[22px] bg-card text-sm shadow-[0_0_0_0.5px_var(--border),0_12px_32px_-12px_rgb(0_0_0/0.25)]"
    >
      <div className="flex items-start gap-3 p-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning">
          <ShieldAlert className="size-[18px]" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 pt-1">
          <CallTarget call={approval.call} />
          <CallPlace
            runner={approval.runnerName}
            directory={callDirectory(approval.call)}
          />
          <p className="mt-2 text-[13px] text-muted">{approval.reason}</p>
        </div>
      </div>
      {error && <p className="px-4 pb-3 text-danger">{error}</p>}
      <div className="grid grid-cols-2 gap-2 px-4 pb-4">
        <button
          type="button"
          disabled={busy}
          onClick={() => onAnswer(false)}
          className="h-11 rounded-xl bg-surface text-[15px] font-semibold text-danger transition-opacity active:opacity-60 disabled:opacity-40"
        >
          拒绝
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAnswer(true)}
          className="h-11 rounded-xl bg-accent text-[15px] font-semibold text-accent-foreground transition-opacity active:opacity-70 disabled:opacity-40"
        >
          批准
        </button>
      </div>
    </section>
  );
}
