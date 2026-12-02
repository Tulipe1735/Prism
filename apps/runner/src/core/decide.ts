import type {
  ApprovalMode,
  PermissionLevel,
  PermissionScope,
  Shell,
  ToolCall,
} from "@prism/protocol";
import type { Target } from "./paths.ts";
import { classifyCommand } from "./classify.ts";

export type Decision =
  | { verdict: "allow" }
  | { verdict: "approval"; reason: string }
  | { verdict: "deny"; reason: string };

/** Everything that governs a decision: the local scope, the shell, the Server's mode. */
export interface Policy {
  scope: PermissionScope;
  shell: Shell;
  mode: ApprovalMode;
}

type Rule = (call: ToolCall, target: Target, policy: Policy) => Decision;

const allow: Decision = { verdict: "allow" };

function outside(target: Target, policy: Policy): Decision {
  return {
    verdict: "deny",
    reason: `${target.path} is outside the root directory ${policy.scope.root}.`,
  };
}

const BY_LEVEL: Record<PermissionLevel, Rule> = {
  "read-only": (call, target, policy) => {
    if (call.tool !== "read_file") {
      return {
        verdict: "deny",
        reason: `This Runner is read-only; ${call.tool} is not allowed.`,
      };
    }
    return target.inside ? allow : outside(target, policy);
  },
  "root-write": (call, target, policy) => {
    if (!target.inside) return outside(target, policy);
    if (call.tool !== "run_command") return allow;
    const risk = classifyCommand(
      call.args.command,
      policy.shell,
      policy.scope.root,
      target.path,
    );
    if (risk.highRisk) return { verdict: "approval", reason: risk.reason };
    return policy.mode === "ask"
      ? { verdict: "approval", reason: "Every command needs approval in ask mode." }
      : allow;
  },
  "full-access": () => allow,
};

/**
 * Whether a tool call runs, waits for approval, or is denied. `target` is the call's path
 * (file tools) or cwd (`run_command`), already resolved against the root directory.
 */
export function decide(call: ToolCall, target: Target, policy: Policy): Decision {
  return BY_LEVEL[policy.scope.level](call, target, policy);
}
