import type { z } from "zod";
import {
  type EntryBody,
  type PendingApproval,
  SessionEntry,
  type SessionEvent,
  SessionView,
  ToolCallId,
} from "@prism/protocol";
import { describe, expect, it } from "vitest";
import {
  reduceSessionEvent,
  type SessionState,
  sessionStateFromView,
  toolCallPhase,
} from "../lib/session-state.ts";

const callA = ToolCallId.parse("call-a");
const callB = ToolCallId.parse("call-b");

function entry(
  id: string,
  body: z.input<typeof EntryBody>,
  parentId: string | null = null,
): SessionEntry {
  return SessionEntry.parse({ id, parentId, createdAt: "2026-12-02T00:00:00Z", body });
}

function approval(toolCallId: ToolCallId, command: string): PendingApproval {
  return {
    toolCallId,
    runnerId: "r1" as PendingApproval["runnerId"],
    runnerName: "wsl",
    call: { tool: "run_command", args: { command } },
    reason: "每条命令都需要审批",
  };
}

function initial(view: Partial<SessionView> = {}): SessionState {
  return sessionStateFromView(
    SessionView.parse({
      session: {
        id: "s1",
        title: "提交",
        updatedAt: "2026-12-02T00:00:00Z",
        status: "running",
      },
      entries: [],
      pendingApprovals: [],
      ...view,
    }),
  );
}

function apply(state: SessionState, ...events: SessionEvent[]): SessionState {
  return events.reduce(reduceSessionEvent, state);
}

const userEntry = entry("e1", { kind: "user", text: "看看最近的提交" });
const assistantEntry = entry(
  "e2",
  {
    kind: "assistant",
    text: "我来查看。",
    toolCalls: [
      { id: callA, name: "run_command", arguments: '{"command":"git log -5"}' },
    ],
  },
  "e1",
);
const resultEntry = entry(
  "e3",
  {
    kind: "tool_result",
    toolCallId: callA,
    runnerId: "r1",
    result: { outcome: "ok", text: "abc123 init\n", exitCode: 0 },
  },
  "e2",
);

describe("sessionStateFromView", () => {
  it("starts from the snapshot with nothing streaming", () => {
    const state = initial({
      entries: [userEntry],
      pendingApprovals: [approval(callA, "ls")],
    });

    expect(state.entries).toEqual([userEntry]);
    expect(state.pendingApprovals).toHaveLength(1);
    expect(state.streamingText).toBe("");
    expect(state.output).toEqual({});
    expect(state.errors).toEqual([]);
  });
});

describe("entry", () => {
  it("appends entries in order", () => {
    const state = apply(
      initial(),
      { type: "entry", entry: userEntry },
      {
        type: "entry",
        entry: assistantEntry,
      },
    );

    expect(state.entries.map((e) => e.id)).toEqual(["e1", "e2"]);
  });

  it("ignores an entry the snapshot already holds", () => {
    const state = apply(initial({ entries: [userEntry] }), {
      type: "entry",
      entry: userEntry,
    });

    expect(state.entries).toEqual([userEntry]);
  });

  it("replaces the streamed text with the persisted assistant entry", () => {
    const state = apply(
      initial(),
      { type: "text_delta", text: "我来" },
      { type: "entry", entry: assistantEntry },
    );

    expect(state.streamingText).toBe("");
    expect(state.entries).toEqual([assistantEntry]);
  });

  it("clears earlier run errors when the user sends a message", () => {
    const state = apply(
      initial(),
      { type: "error", message: "model key missing" },
      { type: "entry", entry: userEntry },
    );

    expect(state.errors).toEqual([]);
  });

  it("finishes the call when its result arrives", () => {
    const state = apply(
      initial(),
      { type: "entry", entry: assistantEntry },
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "abc123" },
      { type: "entry", entry: resultEntry },
    );

    expect(state.output).toEqual({});
    expect(toolCallPhase(state, callA)).toEqual({
      phase: "done",
      result: { outcome: "ok", text: "abc123 init\n", exitCode: 0 },
      runnerId: "r1",
    });
  });

  it("drops the pending approval of a call that already has a result", () => {
    const refused = entry("e3", {
      kind: "tool_result",
      toolCallId: callA,
      runnerId: "r1",
      result: { outcome: "refused" },
    });
    const state = apply(
      initial(),
      { type: "approval_requested", approval: approval(callA, "rm -r build") },
      { type: "entry", entry: refused },
    );

    expect(state.pendingApprovals).toEqual([]);
    expect(toolCallPhase(state, callA)).toMatchObject({
      phase: "done",
      result: { outcome: "refused" },
    });
  });
});

describe("text_delta", () => {
  it("accumulates streamed assistant text", () => {
    const state = apply(
      initial(),
      { type: "text_delta", text: "最近" },
      { type: "text_delta", text: "的提交" },
    );

    expect(state.streamingText).toBe("最近的提交");
  });
});

describe("tool_output", () => {
  it("keeps output per call and merges consecutive chunks of one stream", () => {
    const state = apply(
      initial(),
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "a" },
      { type: "tool_output", toolCallId: callB, stream: "stdout", chunk: "x" },
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "b" },
      { type: "tool_output", toolCallId: callA, stream: "stderr", chunk: "warn" },
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "c" },
    );

    expect(state.output[callA]).toEqual([
      { stream: "stdout", text: "ab" },
      { stream: "stderr", text: "warn" },
      { stream: "stdout", text: "c" },
    ]);
    expect(state.output[callB]).toEqual([{ stream: "stdout", text: "x" }]);
    expect(toolCallPhase(state, callA)).toEqual({
      phase: "running",
      output: state.output[callA],
    });
  });

  it("keeps output that arrives before the approval resolves, and after", () => {
    const state = apply(
      initial(),
      { type: "approval_requested", approval: approval(callA, "npm test") },
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "before " },
      { type: "approval_resolved", toolCallId: callA, granted: true },
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "after" },
    );

    expect(state.pendingApprovals).toEqual([]);
    expect(toolCallPhase(state, callA)).toEqual({
      phase: "running",
      output: [{ stream: "stdout", text: "before after" }],
    });
  });

  it("ignores output that arrives after the call's result", () => {
    const state = apply(initial({ entries: [assistantEntry, resultEntry] }), {
      type: "tool_output",
      toolCallId: callA,
      stream: "stdout",
      chunk: "late",
    });

    expect(state.output).toEqual({});
  });
});

describe("approvals", () => {
  it("holds two pending approvals at once and resolves each on its own", () => {
    const both = apply(
      initial(),
      { type: "approval_requested", approval: approval(callA, "rm -r dist") },
      { type: "approval_requested", approval: approval(callB, "sudo apt install jq") },
    );

    expect(both.pendingApprovals.map((a) => a.toolCallId)).toEqual([callA, callB]);
    expect(toolCallPhase(both, callB)).toMatchObject({ phase: "awaiting_approval" });

    const one = apply(both, {
      type: "approval_resolved",
      toolCallId: callB,
      granted: false,
    });

    expect(one.pendingApprovals.map((a) => a.toolCallId)).toEqual([callA]);
  });

  it("ignores a repeated request for the same call", () => {
    const state = apply(initial({ pendingApprovals: [approval(callA, "ls")] }), {
      type: "approval_requested",
      approval: approval(callA, "ls"),
    });

    expect(state.pendingApprovals).toHaveLength(1);
  });

  it("ignores a request for a call that already finished", () => {
    const state = apply(initial({ entries: [assistantEntry, resultEntry] }), {
      type: "approval_requested",
      approval: approval(callA, "git log -5"),
    });

    expect(state.pendingApprovals).toEqual([]);
  });

  it("ignores a resolution it never saw requested", () => {
    const before = initial();

    expect(
      reduceSessionEvent(before, {
        type: "approval_resolved",
        toolCallId: callA,
        granted: true,
      }),
    ).toBe(before);
  });
});

describe("status", () => {
  it("tracks running", () => {
    const state = apply(
      initial({ session: { ...initial().session, status: "idle" } }),
      {
        type: "status",
        status: "running",
      },
    );

    expect(state.session.status).toBe("running");
  });

  it("clears what can no longer progress once the run stops", () => {
    const state = apply(
      initial({ entries: [assistantEntry] }),
      { type: "text_delta", text: "partial" },
      { type: "tool_output", toolCallId: callA, stream: "stdout", chunk: "abc" },
      { type: "approval_requested", approval: approval(callB, "rm -r dist") },
      { type: "status", status: "idle" },
    );

    expect(state.session.status).toBe("idle");
    expect(state.streamingText).toBe("");
    expect(state.pendingApprovals).toEqual([]);
    expect(toolCallPhase(state, callA)).toEqual({
      phase: "interrupted",
      output: [{ stream: "stdout", text: "abc" }],
    });
  });
});

describe("error", () => {
  it("collects run errors in order", () => {
    const state = apply(
      initial(),
      { type: "error", message: "Runner wsl 离线" },
      { type: "error", message: "模型返回 401" },
    );

    expect(state.errors).toEqual(["Runner wsl 离线", "模型返回 401"]);
  });
});

describe("replay over a snapshot", () => {
  it("reaches the same state when buffered events repeat the snapshot", () => {
    const events: SessionEvent[] = [
      { type: "entry", entry: userEntry },
      { type: "entry", entry: assistantEntry },
      { type: "approval_requested", approval: approval(callA, "git log -5") },
      { type: "approval_resolved", toolCallId: callA, granted: true },
      { type: "entry", entry: resultEntry },
    ];
    const live = apply(initial(), ...events);
    const snapshot = initial({ entries: [userEntry, assistantEntry, resultEntry] });

    expect(apply(snapshot, ...events)).toEqual(live);
  });
});
