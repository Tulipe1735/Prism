import type { ApprovalMode, RunnerId, RunnerView } from "@prism/protocol";
import type { ApiClient } from "../lib/api.ts";
import { Check, Copy, Folder } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import {
  approvalModeLabel,
  environmentLabel,
  levelLabel,
  shellLabel,
} from "../lib/labels.ts";

const MODES: ApprovalMode[] = ["ask", "auto"];

export function RunnersPanel({
  api,
  runners,
  error,
  serverUrl,
  onUpdated,
  onRevoked,
}: {
  api: ApiClient;
  runners: RunnerView[] | null;
  error: string | null;
  serverUrl: string;
  onUpdated: (runner: RunnerView) => void;
  onRevoked: (id: RunnerId) => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center border-b border-border px-3">
        <h2 className="font-semibold">Runner</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && <p className="mb-3 text-sm break-all text-danger">{error}</p>}
        <ul className="flex flex-col gap-3">
          {runners?.map((runner) => (
            <RunnerCard
              key={runner.id}
              api={api}
              runner={runner}
              onUpdated={onUpdated}
              onRevoked={onRevoked}
            />
          ))}
        </ul>
        <AddRunner serverUrl={serverUrl} />
      </div>
    </div>
  );
}

function RunnerCard({
  api,
  runner,
  onUpdated,
  onRevoked,
}: {
  api: ApiClient;
  runner: RunnerView;
  onUpdated: (runner: RunnerView) => void;
  onRevoked: (id: RunnerId) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Approval mode only decides anything under root-write; the other levels fix it.
  const canSwitch = runner.scope?.level === "root-write";

  async function act(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl border border-border p-3 text-sm">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={`size-2 shrink-0 rounded-full ${runner.online ? "bg-success" : "bg-muted/50"}`}
        />
        <span className="min-w-0 flex-1 truncate font-medium">{runner.name}</span>
        <span
          className={`shrink-0 text-xs ${runner.online ? "text-success" : "text-muted"}`}
        >
          {runner.online ? "在线" : "离线"}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {environmentLabel[runner.environment]} · {shellLabel[runner.shell]}
        {runner.scope && ` · ${levelLabel[runner.scope.level]}`}
      </p>
      {runner.scope ? (
        <p className="mt-1 flex items-start gap-1 text-xs text-muted">
          <Folder className="mt-px size-3.5 shrink-0" aria-label="根目录" />
          <span className="font-mono break-all">{runner.scope.root}</span>
        </p>
      ) : (
        <p className="mt-1 text-xs text-muted">尚未连接</p>
      )}
      <div
        role="group"
        aria-label="审批模式"
        className="mt-3 grid grid-cols-2 gap-0.5 rounded-lg border border-border p-0.5"
      >
        {MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={runner.approvalMode === mode}
            disabled={!canSwitch || busy}
            onClick={() =>
              void act(async () =>
                onUpdated(await api.setApprovalMode(runner.id, mode)),
              )
            }
            className="h-8 rounded-md text-xs text-muted disabled:opacity-50 aria-pressed:bg-surface aria-pressed:font-medium aria-pressed:text-foreground"
          >
            {approvalModeLabel[mode]}
          </button>
        ))}
      </div>
      {confirming ? (
        <div className="mt-3 flex items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-danger">
            吊销后 Runner 立即断开
          </span>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="h-8 rounded-md px-2 text-xs"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await api.revokeRunner(runner.id);
                onRevoked(runner.id);
              })
            }
            className="h-8 rounded-md bg-danger px-3 text-xs font-medium text-white disabled:opacity-50"
          >
            确认吊销
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="mt-3 h-8 text-xs text-danger"
        >
          吊销
        </button>
      )}
      {error && <p className="mt-2 text-xs break-all text-danger">{error}</p>}
    </li>
  );
}

function AddRunner({ serverUrl }: { serverUrl: string }) {
  const runnerPackage =
    "https://github.com/Tulipe1735/Prism/releases/download/web-m1-preview.1/tulipe1735-prism-runner-0.1.0.tgz";
  const command = `npm exec --yes --package=${runnerPackage} -- prism-runner connect --server ${serverUrl}`;
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard (plain http, old browser): the command is select-all on tap.
    }
  }

  return (
    <section className="mt-4 rounded-xl border border-dashed border-border p-3 text-sm">
      <h3 className="font-medium">添加 Runner</h3>
      <div className="mt-2 flex items-start gap-1 rounded-lg bg-surface py-1 pr-1 pl-2.5">
        <code className="min-w-0 flex-1 py-1 font-mono text-xs break-all select-all">
          {command}
        </code>
        <button
          type="button"
          aria-label={copied ? "已复制" : "复制命令"}
          onClick={() => void copy()}
          className="flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-background"
        >
          {copied ? (
            <Check className="size-4 text-success" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">
        命令直接在你的电脑上运行，没有沙箱；高风险命令审批只是防误操作的护栏，不是安全边界。
      </p>
    </section>
  );
}
