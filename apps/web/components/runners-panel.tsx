import type {
  ApprovalMode,
  RunnerId,
  RunnerMcpView,
  RunnerSandbox,
  RunnerView,
} from "@prism/protocol";
import type { ApiClient } from "../lib/api.ts";
import { Check, Copy, Folder, Plug, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import {
  approvalModeLabel,
  environmentLabel,
  levelLabel,
  shellLabel,
} from "../lib/labels.ts";
import { plainButtonClass } from "../lib/ui.ts";
import { Segmented } from "./segmented.tsx";

const MODES: Array<{ value: ApprovalMode; label: string }> = (
  ["ask", "auto"] as const
).map((mode) => ({ value: mode, label: approvalModeLabel[mode] }));

export function RunnersPanel({
  api,
  runners,
  error,
  serverUrl,
  onUpdated,
  onRevoked,
  onSkillImported,
}: {
  api: ApiClient;
  runners: RunnerView[] | null;
  error: string | null;
  serverUrl: string;
  onUpdated: (runner: RunnerView) => void;
  onRevoked: (id: RunnerId) => void;
  onSkillImported: () => Promise<void>;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center px-4">
        <h2 className="text-[22px] font-bold tracking-tight">Runner</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {error && (
          <p className="mb-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm break-all text-danger">
            {error}
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {runners?.map((runner) => (
            <RunnerCard
              key={runner.id}
              api={api}
              runner={runner}
              onUpdated={onUpdated}
              onRevoked={onRevoked}
              onSkillImported={onSkillImported}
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
  onSkillImported,
}: {
  api: ApiClient;
  runner: RunnerView;
  onUpdated: (runner: RunnerView) => void;
  onRevoked: (id: RunnerId) => void;
  onSkillImported: () => Promise<void>;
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
    <li className="rounded-2xl bg-card p-4 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={`size-2 shrink-0 rounded-full ${runner.online ? "bg-success shadow-[0_0_6px_var(--success)]" : "bg-muted/50"}`}
        />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">
          {runner.name}
        </span>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${runner.online ? "bg-success/12 text-success" : "bg-surface text-muted"}`}
        >
          {runner.online ? "在线" : "离线"}
        </span>
      </div>
      <p className="mt-1.5 text-xs text-muted">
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
      {runner.online && runner.sandbox && (
        <Sandbox
          sandbox={runner.sandbox}
          root={runner.scope?.root}
          writableDirs={runner.scope?.writableDirs ?? []}
        />
      )}
      {runner.online && runner.mcp && <McpServers mcp={runner.mcp} />}
      {runner.online && runner.clis.length > 0 && (
        <section
          aria-label="CLI-Anything"
          className="mt-3 border-t border-border pt-2.5"
        >
          <h3 className="text-xs font-semibold text-muted">CLI-Anything</h3>
          <ul className="mt-1 space-y-2">
            {runner.clis.map((cli) => (
              <CliSkill
                key={cli.name}
                cli={cli}
                onImport={async () => {
                  await api.importRunnerSkill(runner.id, cli.name);
                  await onSkillImported();
                }}
              />
            ))}
          </ul>
        </section>
      )}
      <div className="mt-3">
        <Segmented
          label="审批模式"
          options={MODES}
          value={runner.approvalMode}
          disabled={!canSwitch || busy}
          onChange={(mode) =>
            void act(async () => onUpdated(await api.setApprovalMode(runner.id, mode)))
          }
        />
      </div>
      {confirming ? (
        <div className="mt-3 flex animate-fade-in items-center gap-2 rounded-xl bg-danger/10 py-1.5 pr-1.5 pl-3">
          <span className="min-w-0 flex-1 text-xs text-danger">
            吊销后 Runner 立即断开
          </span>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="h-8 rounded-lg px-2.5 text-[13px] font-medium transition-opacity active:opacity-50"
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
            className="h-8 rounded-lg bg-danger px-3 text-[13px] font-semibold text-white transition-opacity active:opacity-70 disabled:opacity-50"
          >
            确认吊销
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className={`${plainButtonClass} mt-2 text-[13px] text-danger`}
        >
          吊销
        </button>
      )}
      {error && <p className="mt-2 text-xs break-all text-danger">{error}</p>}
    </li>
  );
}

type RunnerCli = RunnerView["clis"][number];

const missingSkillReason: Record<
  Extract<RunnerCli["skill"], { status: "missing" }>["reason"],
  string
> = {
  "metadata-not-found": "未找到 CLI 的 Python 包元数据",
  "skill-not-found": "包内缺少 SKILL.md",
  "skill-too-large": "SKILL.md 超过 64 KB",
  "skill-unreadable": "无法读取包内的 SKILL.md",
  "report-too-large": "SKILL.md 超出 Runner 报告的总大小上限",
};

function CliSkill({
  cli,
  onImport,
}: {
  cli: RunnerCli;
  onImport: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function importSkill(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await onImport();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="text-xs">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <span className="min-w-0 font-mono break-all">{cli.name}</span>
        {cli.imported ? (
          <span className="text-success">Skill 已导入</span>
        ) : cli.skill.status === "available" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void importSkill()}
            className="min-h-7 rounded-full bg-accent/12 px-3 font-semibold text-accent transition-opacity active:opacity-60 disabled:opacity-50"
          >
            {busy ? "导入中…" : "导入 skill"}
          </button>
        ) : null}
      </div>
      <p className="font-mono break-all text-muted">{cli.path}</p>
      {cli.skill.status === "missing" && (
        <p className="mt-0.5 text-warning">{missingSkillReason[cli.skill.reason]}</p>
      )}
      {error && (
        <p role="alert" className="mt-0.5 break-all text-danger">
          {error}
        </p>
      )}
    </li>
  );
}

const sandboxKind: Record<
  Extract<RunnerSandbox, { status: "active" }>["kind"],
  string
> = { landlock: "Landlock", seatbelt: "Seatbelt" };

/** Whether root-write commands are confined; an unavailable sandbox says why. */
function Sandbox({
  sandbox,
  root,
  writableDirs,
}: {
  sandbox: RunnerSandbox;
  root: string | undefined;
  writableDirs: string[];
}) {
  if (sandbox.status === "unavailable") {
    return (
      <p className="mt-1 flex items-start gap-1 text-xs text-warning">
        <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden />
        <span className="break-all">{`命令无沙箱：${sandbox.reason}`}</span>
      </p>
    );
  }
  const extra = writableDirs.filter((dir) => dir !== root);
  return (
    <div className="mt-1 text-xs text-muted">
      <p className="flex items-center gap-1">
        <ShieldCheck className="size-3.5 shrink-0 text-success" aria-hidden />
        {`命令写入受限 · ${sandboxKind[sandbox.kind]}`}
      </p>
      {extra.length > 0 && (
        <ul aria-label="额外可写目录" className="mt-0.5 pl-4.5 font-mono">
          {extra.map((dir) => (
            <li key={dir} className="break-all">
              {dir}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Local MCP servers from `~/.prism-runner/mcp.json`; failures stay visible. */
function McpServers({ mcp }: { mcp: RunnerMcpView }) {
  if (!mcp.error && mcp.servers.length === 0) return null;
  return (
    <section aria-label="本地 MCP" className="mt-3 border-t border-border pt-2.5">
      <h3 className="flex items-center gap-1 text-xs font-semibold text-muted">
        <Plug className="size-3.5" aria-hidden />
        MCP
      </h3>
      {mcp.error && (
        <p className="mt-1 text-xs break-all text-danger">{`mcp.json：${mcp.error}`}</p>
      )}
      <ul className="mt-1 flex flex-col gap-1">
        {mcp.servers.map((server) => (
          <li key={server.name} className="text-xs">
            <div className="flex items-center gap-2">
              <span
                aria-hidden
                className={`size-1.5 shrink-0 rounded-full ${server.status === "ready" ? "bg-success" : "bg-danger"}`}
              />
              <span className="min-w-0 flex-1 truncate font-mono">{server.name}</span>
              <span
                className={`shrink-0 ${server.status === "ready" ? "text-muted" : "text-danger"}`}
              >
                {server.status === "ready" ? `${server.toolCount} 个工具` : "连接失败"}
              </span>
            </div>
            {server.error && (
              <p className="mt-0.5 pl-3.5 break-all text-danger">{server.error}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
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
    <section className="mt-4 rounded-2xl bg-card p-4 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
      <h3 className="text-[15px] font-semibold">添加 Runner</h3>
      <div className="mt-2.5 flex items-start gap-1 rounded-xl bg-surface py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 py-1 font-mono text-xs break-all select-all">
          {command}
        </code>
        <button
          type="button"
          aria-label={copied ? "已复制" : "复制命令"}
          onClick={() => void copy()}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-accent transition-opacity active:opacity-50"
        >
          {copied ? (
            <Check className="size-4 animate-pop-in text-success" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
        </button>
      </div>
      <p className="mt-2.5 text-xs leading-relaxed text-muted">
        命令在你的电脑上运行。Linux、WSL 和 macOS
        上，「根目录内可写」档位限制命令能写入的位置；Windows
        上没有命令沙箱。高风险命令审批只是防误操作的护栏。
      </p>
    </section>
  );
}
