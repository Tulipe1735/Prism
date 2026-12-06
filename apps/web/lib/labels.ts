import type {
  ApprovalMode,
  Environment,
  PermissionLevel,
  Shell,
  ToolResult,
} from "@prism/protocol";

export const environmentLabel: Record<Environment, string> = {
  windows: "Windows",
  wsl: "WSL",
  linux: "Linux",
  macos: "macOS",
};

export const shellLabel: Record<Shell, string> = {
  powershell: "PowerShell",
  bash: "bash",
};

export const levelLabel: Record<PermissionLevel, string> = {
  "read-only": "只读",
  "root-write": "根目录内可写",
  "full-access": "完全访问",
};

export const approvalModeLabel: Record<ApprovalMode, string> = {
  ask: "逐条审批",
  auto: "自动执行",
};

export type Tone = "success" | "warning" | "danger" | "muted";

/** A tinted capsule for a status. */
export const tonePillClass: Record<Tone, string> = {
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-danger/12 text-danger",
  muted: "bg-surface text-muted",
};

export const outcomeLabel: Record<
  ToolResult["outcome"],
  { label: string; tone: Tone }
> = {
  ok: { label: "完成", tone: "success" },
  denied: { label: "超出权限范围", tone: "danger" },
  refused: { label: "已拒绝", tone: "danger" },
  error: { label: "出错", tone: "danger" },
  cancelled: { label: "已取消", tone: "muted" },
  timeout: { label: "已超时", tone: "warning" },
  unavailable: { label: "Runner 不可用", tone: "danger" },
  instructions: { label: "已加载指令", tone: "muted" },
};

/** Where a command runs when the call names no `cwd`. */
export const ROOT_DIRECTORY = "根目录";
