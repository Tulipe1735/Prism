import type { ApprovalMode, PermissionLevel, ToolCall } from "@prism/protocol";
import type { Target } from "../src/core/paths.ts";
import { describe, expect, it } from "vitest";
import { decide } from "../src/core/decide.ts";

const root = "/home/me/work";
const inside: Target = { path: "/home/me/work/src", inside: true };
const outside: Target = { path: "/etc", inside: false };

const calls = {
  "run_command (plain)": { tool: "run_command", args: { command: "ls -la" } },
  "run_command (high-risk)": { tool: "run_command", args: { command: "rm -rf build" } },
  read_file: { tool: "read_file", args: { path: "a.ts" } },
  write_file: { tool: "write_file", args: { path: "a.ts", content: "x" } },
  edit_file: { tool: "edit_file", args: { path: "a.ts", oldText: "a", newText: "b" } },
} satisfies Record<string, ToolCall>;

type Verdict = "allow" | "approval" | "deny";
/** Verdicts in [ask, auto] order. */
type Row = Record<"inside" | "outside", [Verdict, Verdict]>;

const all = (verdict: Verdict): Row => ({
  inside: [verdict, verdict],
  outside: [verdict, verdict],
});

// The permission table from docs/rewrite-plan.md, one row per level and tool.
const expected: Record<PermissionLevel, Record<keyof typeof calls, Row>> = {
  "read-only": {
    "run_command (plain)": all("deny"),
    "run_command (high-risk)": all("deny"),
    read_file: { inside: ["allow", "allow"], outside: ["deny", "deny"] },
    write_file: all("deny"),
    edit_file: all("deny"),
  },
  "root-write": {
    "run_command (plain)": { inside: ["approval", "allow"], outside: ["deny", "deny"] },
    "run_command (high-risk)": {
      inside: ["approval", "approval"],
      outside: ["deny", "deny"],
    },
    read_file: { inside: ["allow", "allow"], outside: ["deny", "deny"] },
    write_file: { inside: ["allow", "allow"], outside: ["deny", "deny"] },
    edit_file: { inside: ["allow", "allow"], outside: ["deny", "deny"] },
  },
  "full-access": {
    "run_command (plain)": all("allow"),
    "run_command (high-risk)": all("allow"),
    read_file: all("allow"),
    write_file: all("allow"),
    edit_file: all("allow"),
  },
};

const modes: ApprovalMode[] = ["ask", "auto"];
const cases = Object.entries(expected).flatMap(([level, byCall]) =>
  Object.entries(byCall).flatMap(([name, row]) =>
    (["inside", "outside"] as const).flatMap((where) =>
      modes.map((mode, index) => ({
        level: level as PermissionLevel,
        name: name as keyof typeof calls,
        where,
        mode,
        verdict: row[where][index]!,
      })),
    ),
  ),
);

describe("decide", () => {
  it.each(cases)(
    "$level, $mode: $name $where the root → $verdict",
    ({ level, name, where, mode, verdict }) => {
      const decision = decide(calls[name], where === "inside" ? inside : outside, {
        scope: { root, level },
        shell: "bash",
        mode,
      });
      expect(decision.verdict).toBe(verdict);
    },
  );

  it("names the path when it denies a write outside the root", () => {
    const decision = decide(calls.write_file, outside, {
      scope: { root, level: "root-write" },
      shell: "bash",
      mode: "auto",
    });
    expect(decision).toMatchObject({
      verdict: "deny",
      reason: expect.stringContaining("/etc"),
    });
  });

  it("classifies relative paths against the command's cwd", () => {
    const decision = decide(
      { tool: "run_command", args: { command: "cat ../../../etc/hosts" } },
      inside,
      { scope: { root, level: "root-write" }, shell: "bash", mode: "auto" },
    );
    expect(decision.verdict).toBe("approval");
  });
});
