"use client";

import type { RunnerView } from "@prism/protocol";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { environmentLabel, shellLabel } from "../lib/labels.ts";
import { SERVER_URL, useApi } from "../lib/use-api.ts";

type Approval =
  | { state: "idle" }
  | { state: "approving" }
  | { state: "approved"; runner: RunnerView }
  | { state: "failed"; message: string };

export function DeviceApproval({ initialCode }: { initialCode: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-sm">
        <h1 className="text-lg font-semibold">连接 Runner</h1>
        {SERVER_URL ? (
          <ApproveDevice initialCode={initialCode} />
        ) : (
          <p className="mt-4 text-sm text-danger">
            未配置 NEXT_PUBLIC_PRISM_SERVER_URL
          </p>
        )}
      </div>
    </main>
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
      <div className="mt-6 rounded-xl border border-border p-4">
        <p className="flex items-center gap-2 font-medium text-success">
          <CircleCheck className="size-5" aria-hidden />
          已批准
        </p>
        <p className="mt-3 font-medium break-all">{runner.name}</p>
        <p className="text-sm text-muted">
          {environmentLabel[runner.environment]} · {shellLabel[runner.shell]}
        </p>
        <p className="mt-3 text-sm text-muted">回到终端，设定根目录与档位。</p>
        <Link
          href="/"
          className="mt-4 flex h-10 items-center justify-center rounded-lg bg-accent text-sm font-medium text-accent-foreground"
        >
          打开工作台
        </Link>
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => void approve(event)}
      className="mt-6 flex flex-col gap-3"
    >
      <input
        value={code}
        onChange={(event) => setCode(event.target.value)}
        aria-label="设备码"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-14 w-full rounded-xl border border-border bg-surface text-center font-mono text-2xl tracking-[0.2em] outline-none focus:border-accent"
      />
      <p className="text-sm text-muted">确认与终端显示的设备码一致，再批准。</p>
      <button
        type="submit"
        disabled={!code.trim() || approval.state === "approving"}
        className="h-11 rounded-lg bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        批准
      </button>
      {approval.state === "failed" && (
        <p role="alert" className="text-sm break-all text-danger">
          {approval.message}
        </p>
      )}
    </form>
  );
}
