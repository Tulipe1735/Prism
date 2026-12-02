import type { RunnerId, SessionId } from "@prism/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  callsTool,
  type EventStream,
  type FakeRunner,
  type Harness,
  says,
  startServer,
} from "./harness.ts";

let h: Harness;
let aliceRunnerId: RunnerId;
let aliceRunner: FakeRunner;
let aliceSession: SessionId;
let aliceEvents: EventStream;

describe("isolation", () => {
  beforeEach(async () => {
    h = await startServer();
    ({ runnerId: aliceRunnerId, runner: aliceRunner } = await h.connectRunner("alice"));
    await h.setModel("alice");
    await h.setModel("bob");
    aliceSession = await h.createSession("alice");
    aliceEvents = await h.events("alice", aliceSession);
  });
  afterEach(async () => {
    await h.close();
  });

  describe("cross-user isolation", () => {
    it("user B cannot list, patch or revoke user A's Runner", async () => {
      expect((await h.api("bob", "GET", "/runners")).body).toEqual([]);
      expect(
        (
          await h.api("bob", "PATCH", `/runners/${aliceRunnerId}`, {
            approvalMode: "auto",
          })
        ).status,
      ).toBe(404);
      expect((await h.api("bob", "DELETE", `/runners/${aliceRunnerId}`)).status).toBe(
        404,
      );

      const [runner] = (await h.api("alice", "GET", "/runners")).body;
      expect(runner).toMatchObject({
        id: aliceRunnerId,
        online: true,
        approvalMode: "ask",
      });
      expect(aliceRunner.frames.pending).toEqual([]);
    });

    it("user B cannot dispatch tools to user A's Runner", async () => {
      const bobSession = await h.createSession("bob");
      const bobEvents = await h.events("bob", bobSession);
      h.model.script(
        callsTool("call_1", "run_command", {
          runner: aliceRunnerId,
          command: "cat ~/.ssh/id_rsa",
        }),
        says("I cannot reach that Runner."),
      );
      await h.api("bob", "POST", `/sessions/${bobSession}/messages`, { text: "go" });
      await bobEvents.idle();

      const { entries } = (await h.api("bob", "GET", `/sessions/${bobSession}`)).body;
      expect(entries[2].body).toEqual({
        kind: "tool_result",
        toolCallId: "call_1",
        runnerId: aliceRunnerId,
        result: {
          outcome: "unavailable",
          message: `No Runner with id ${aliceRunnerId} belongs to this account.`,
        },
      });
      expect(h.model.requests[0]!.messages[0]!.content).not.toContain(aliceRunnerId);
      expect(aliceRunner.frames.pending).toEqual([]);
    });

    it("user B cannot read, drive or answer approvals in user A's session", async () => {
      h.model.script(
        callsTool("call_1", "run_command", { runner: aliceRunnerId, command: "ls" }),
        says("Done."),
      );
      await h.api("alice", "POST", `/sessions/${aliceSession}/messages`, {
        text: "ls",
      });
      const call = await aliceRunner.next("call");
      aliceRunner.send({ type: "approval_required", id: call.id, reason: "ask mode" });
      await aliceEvents.next("approval_requested");

      expect((await h.api("bob", "GET", "/sessions")).body).toEqual([]);
      for (const [method, path, body] of [
        ["GET", `/sessions/${aliceSession}`, undefined],
        ["GET", `/sessions/${aliceSession}/events`, undefined],
        ["POST", `/sessions/${aliceSession}/messages`, { text: "hi" }],
        ["POST", `/sessions/${aliceSession}/approvals/call_1`, { granted: true }],
        ["POST", `/sessions/${aliceSession}/cancel`, undefined],
      ] as const) {
        const response = await h.api("bob", method, path, body);
        expect(response.status, `${method} ${path}`).toBe(404);
      }

      // Alice's approval is untouched and still hers to answer.
      expect(aliceRunner.frames.pending).toEqual([]);
      const view = (await h.api("alice", "GET", `/sessions/${aliceSession}`)).body;
      expect(view.session.status).toBe("running");
      expect(view.pendingApprovals).toHaveLength(1);
      await h.api("alice", "POST", `/sessions/${aliceSession}/approvals/call_1`, {
        granted: true,
      });
      expect(await aliceRunner.next("approval")).toMatchObject({ granted: true });
      aliceRunner.send({
        type: "result",
        id: call.id,
        result: { outcome: "ok", text: "" },
      });
      await aliceEvents.idle();
    });
  });
});
