"use client";

import type { RunnerView } from "@prism/protocol";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { environmentLabel, shellLabel } from "../lib/labels.ts";
import { primaryButtonClass } from "../lib/ui.ts";
import { SERVER_URL, useApi } from "../lib/use-api.ts";
import { CenteredPage } from "./prism-mark.tsx";

const cardClass =
  "flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.12)]";

type Approval =
  | { state: "idle" }
  | { state: "approving" }
  | { state: "approved"; runner: RunnerView }
  | { state: "failed"; message: string };

export function DeviceApproval({ initialCode }: { initialCode: string }) {
  return (
    <CenteredPage title="连接 Runner">
      {SERVER_URL ? (
        <ApproveDevice initialCode={initialCode} />
      ) : (
        <p className="text-center text-sm text-danger">
          未配置 NEXT_PUBLIC_PRISM_SERVER_URL
        </p>
      )}
    </CenteredPage>
  );
}

function ApproveDevice({ initialCode }: { initialCode: string }) {
  const api = useApi();
  const [code, setCode] = useState(initialCode);
  const [approval, setApproval] = useState<Approval>({ state: "idle" });

  async function approve(event: FormEvent): Promise<void> {
    event.preventDefault();
    setApproval({ state: "approving" });
    try {
      const { runner } = await api.approveDevice(code.trim());
      setApproval({ state: "approved", runner });
    } catch (caught) {
      setApproval({ state: "failed", message: errorMessage(caught) });
    }
  }

  if (approval.state === "approved") {
    const { runner } = approval;
    return (
      <div className={`${cardClass} items-center text-center`}>
        <p className="flex items-center gap-1.5 text-[15px] font-semibold text-success">
          <CircleCheck className="size-5" aria-hidden />
          已批准
        </p>
        <div>
          <p className="text-[17px] font-semibold break-all">{runner.name}</p>
          <p className="mt-0.5 text-[13px] text-muted">
            {environmentLabel[runner.environment]} · {shellLabel[runner.shell]}
          </p>
        </div>
        <p className="text-[15px] text-muted">回到终端，设定根目录与档位。</p>
        <Link href="/" className={`${primaryButtonClass} w-full`}>
          打开工作台
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void approve(event)} className={cardClass}>
      <input
        value={code}
        onChange={(event) => setCode(event.target.value)}
        aria-label="设备码"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-16 w-full rounded-2xl bg-surface text-center font-mono text-[28px] font-semibold tracking-[0.25em] text-foreground outline-none transition-shadow focus:ring-2 focus:ring-accent/50"
      />
      <p className="text-center text-[13px] text-muted">
        确认与终端显示的设备码一致，再批准。
      </p>
      <button
        type="submit"
        disabled={!code.trim() || approval.state === "approving"}
        className={primaryButtonClass}
      >
        批准
      </button>
      {approval.state === "failed" && (
        <p role="alert" className="text-center text-sm break-all text-danger">
          {approval.message}
        </p>
      )}
    </form>
  );
}
