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
      className="rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm"
    >
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <div className="min-w-0 flex-1">
          <CallTarget call={approval.call} />
          <CallPlace
            runner={approval.runnerName}
            directory={callDirectory(approval.call)}
          />
          <p className="mt-2 text-muted">{approval.reason}</p>
        </div>
      </div>
      {error && <p className="mt-2 text-danger">{error}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onAnswer(false)}
          className="h-10 rounded-lg border border-border bg-background font-medium disabled:opacity-50"
        >
          拒绝
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAnswer(true)}
          className="h-10 rounded-lg bg-accent font-medium text-accent-foreground disabled:opacity-50"
        >
          批准
        </button>
      </div>
    </section>
  );
}
