import type { RunnerId, SessionEntry, SessionId } from "@prism/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  callsTool,
  type EventStream,
  type FakeRunner,
  type Harness,
  MODEL_KEY,
  says,
  startServer,
  streamsUntilCancelled,
} from "./harness.ts";

let h: Harness;
let runnerId: RunnerId;
let runner: FakeRunner;
let sessionId: SessionId;
let events: EventStream;

describe("agent", () => {
  beforeEach(async () => {
    h = await startServer();
    ({ runnerId, runner } = await h.connectRunner("alice"));
    await h.setModel("alice");
    sessionId = await h.createSession("alice");
    events = await h.events("alice", sessionId);
  });
  afterEach(async () => {
    await h.close();
  });

  async function send(text: string): Promise<void> {
    const response = await h.api("alice", "POST", `/sessions/${sessionId}/messages`, {
      text,
    });
    expect(response.status).toBe(202);
  }

  async function entries(): Promise<SessionEntry[]> {
    return (await h.api("alice", "GET", `/sessions/${sessionId}`)).body.entries;
  }

  function bodies(list: SessionEntry[]): SessionEntry["body"][] {
    return list.map((entry) => entry.body);
  }

  const GIT_LOG = { command: "git log -5", cwd: "prism" };

  describe("agent loop", () => {
    it("answers without tools", async () => {
      h.model.script(says("Hello."));
      await send("hi");
      expect(await events.next("text_delta")).toEqual({
        type: "text_delta",
        text: "Hello.",
      });
      await events.idle();
      expect(bodies(await entries())).toEqual([
        { kind: "user", text: "hi" },
        { kind: "assistant", text: "Hello.", toolCalls: [] },
      ]);
      // The key reaches the model opened, and the prompt lists the online Runner.
      const [request] = h.model.requests;
      expect(request!.model).toEqual({
        baseUrl: "https://model.test/v1",
        model: "deepseek-flash",
        apiKey: MODEL_KEY,
      });
      const system = request!.messages[0]!;
      expect(system.role).toBe("system");
      expect(system.content).toContain(`id: ${runnerId}; name: laptop-wsl`);
      expect(system.content).toContain("root: /home/me/work; level: root-write");
      expect(request!.tools.map((tool) => tool.name)).toEqual([
        "run_command",
        "read_file",
        "write_file",
        "edit_file",
        "web_fetch",
        "load_skill",
      ]);
      expect(request!.tools[0]!.parameters).toMatchObject({
        required: ["command", "runner"],
      });
    });

    it("dispatches public page reads on the Server and rejects a private target", async () => {
      h.model.script(
        callsTool("call_private", "web_fetch", { url: "http://169.254.169.254/" }),
        says("The page cannot be fetched."),
      );
      await send("Read the page.");
      await events.idle();
      expect(bodies(await entries())[2]).toMatchObject({
        kind: "tool_result",
        runnerId: null,
        result: {
          outcome: "error",
          message: "web_fetch only connects to public addresses.",
        },
      });
    });

    it("runs an approved command, streams its output, and lets the model follow up", async () => {
      h.model.script(
        callsTool("call_1", "run_command", { runner: runnerId, ...GIT_LOG }),
        says("Two commits."),
      );
      await send("show recent commits");

      const call = await runner.next("call");
      expect(call.call).toEqual({ tool: "run_command", args: GIT_LOG });
      runner.send({ type: "approval_required", id: call.id, reason: "ask mode" });

      const approval = {
        toolCallId: "call_1",
        runnerId,
        runnerName: "laptop-wsl",
        call: { tool: "run_command", args: GIT_LOG },
        reason: "ask mode",
      };
      expect((await events.next("approval_requested")).approval).toEqual(approval);
      const pending = await h.api("alice", "GET", `/sessions/${sessionId}`);
      expect(pending.body.session.status).toBe("running");
      expect(pending.body.pendingApprovals).toEqual([approval]);

      const answered = await h.api(
        "alice",
        "POST",
        `/sessions/${sessionId}/approvals/call_1`,
        { granted: true },
      );
      expect(answered.status).toBe(204);
      expect(await runner.next("approval")).toEqual({
        type: "approval",
        id: call.id,
        granted: true,
      });
      expect(await events.next("approval_resolved")).toEqual({
        type: "approval_resolved",
        toolCallId: "call_1",
        granted: true,
      });

      runner.send({
        type: "output",
        id: call.id,
        stream: "stdout",
        chunk: "abc1 first\n",
      });
      runner.send({
        type: "output",
        id: call.id,
        stream: "stderr",
        chunk: "warning\n",
      });
      runner.send({
        type: "result",
        id: call.id,
        result: { outcome: "ok", text: "abc1 first\nwarning\n", exitCode: 0 },
      });
      expect(await events.next("tool_output")).toEqual({
        type: "tool_output",
        toolCallId: "call_1",
        stream: "stdout",
        chunk: "abc1 first\n",
      });
      expect((await events.next("tool_output")).stream).toBe("stderr");
      // `next` drops what it skips, so these also prove the order.
      expect((await events.next("entry")).entry.body.kind).toBe("tool_result");
      expect((await events.next("entry")).entry.body).toMatchObject({
        kind: "assistant",
        text: "Two commits.",
      });
      await events.idle();

      expect(bodies(await entries())).toEqual([
        { kind: "user", text: "show recent commits" },
        {
          kind: "assistant",
          text: "",
          toolCalls: [
            {
              id: "call_1",
              name: "run_command",
              arguments: JSON.stringify({ runner: runnerId, ...GIT_LOG }),
            },
          ],
        },
        {
          kind: "tool_result",
          toolCallId: "call_1",
          runnerId,
          result: { outcome: "ok", text: "abc1 first\nwarning\n", exitCode: 0 },
        },
        { kind: "assistant", text: "Two commits.", toolCalls: [] },
      ]);
      expect(h.model.requests[1]!.messages.at(-1)).toEqual({
        role: "tool",
        toolCallId: "call_1",
        content: "abc1 first\nwarning\n\n[exit code 0]",
      });
      expect(
        (await h.api("alice", "GET", `/sessions/${sessionId}`)).body,
      ).toMatchObject({
        session: { status: "idle", title: "show recent commits" },
        pendingApprovals: [],
      });
    });

    it("relays a refusal and gives the model the refused result", async () => {
      h.model.script(
        callsTool("call_1", "run_command", {
          runner: runnerId,
          command: "rm -r build",
        }),
        says("Understood."),
      );
      await send("clean up");
      const call = await runner.next("call");
      runner.send({
        type: "approval_required",
        id: call.id,
        reason: "recursive delete",
      });
      await events.next("approval_requested");

      await h.api("alice", "POST", `/sessions/${sessionId}/approvals/call_1`, {
        granted: false,
      });
      expect(await runner.next("approval")).toMatchObject({
        id: call.id,
        granted: false,
      });
      runner.send({ type: "result", id: call.id, result: { outcome: "refused" } });
      await events.idle();

      expect(bodies(await entries())[2]).toMatchObject({
        kind: "tool_result",
        result: { outcome: "refused" },
      });
      expect(h.model.requests[1]!.messages.at(-1)).toMatchObject({
        role: "tool",
        content: "The user refused this call.",
      });
    });

    it("records a call the Runner's scope denies", async () => {
      h.model.script(
        callsTool("call_1", "write_file", {
          runner: runnerId,
          path: "/etc/hosts",
          content: "",
        }),
        says("That path is outside the root."),
      );
      await send("edit hosts");
      const call = await runner.next("call");
      expect(call.call).toEqual({
        tool: "write_file",
        args: { path: "/etc/hosts", content: "" },
      });
      runner.send({
        type: "result",
        id: call.id,
        result: { outcome: "denied", reason: "outside the root directory" },
      });
      await events.idle();
      expect(bodies(await entries())[2]).toEqual({
        kind: "tool_result",
        toolCallId: "call_1",
        runnerId,
        result: { outcome: "denied", reason: "outside the root directory" },
      });
    });

    it("answers unavailable for an offline Runner and never reroutes the call", async () => {
      const offline = await h.registerRunner("alice", {
        name: "desktop-pwsh",
        environment: "windows",
        shell: "powershell",
      });
      h.model.script(
        callsTool("call_1", "run_command", {
          runner: offline.runnerId,
          command: "dir",
        }),
        says("The Windows Runner is offline."),
      );
      await send("list files on windows");
      await events.idle();
      expect(bodies(await entries())[2]).toEqual({
        kind: "tool_result",
        toolCallId: "call_1",
        runnerId: offline.runnerId,
        result: {
          outcome: "unavailable",
          message: 'Runner "desktop-pwsh" is offline.',
        },
      });
      // The online Runner received nothing.
      expect(runner.frames.pending).toEqual([]);
    });

    it("answers unavailable when the Runner drops mid-call", async () => {
      h.model.script(
        callsTool("call_1", "run_command", { runner: runnerId, ...GIT_LOG }),
        says("The Runner went away."),
      );
      await send("show commits");
      await runner.next("call");
      runner.close();
      await events.idle();
      expect(bodies(await entries())[2]).toMatchObject({
        kind: "tool_result",
        result: { outcome: "unavailable" },
      });
    });

    it("records malformed tool calls as errors and keeps going", async () => {
      h.model.script(
        callsTool("call_1", "delete_disk", { runner: runnerId }),
        callsTool("call_2", "run_command", { command: "ls" }),
        says("Sorry."),
      );
      await send("go");
      await events.idle();
      const results = bodies(await entries()).filter(
        (body) => body.kind === "tool_result",
      );
      expect(results).toEqual([
        {
          kind: "tool_result",
          toolCallId: "call_1",
          runnerId: null,
          result: { outcome: "error", message: 'Unknown tool "delete_disk".' },
        },
        {
          kind: "tool_result",
          toolCallId: "call_2",
          runnerId: null,
          result: {
            outcome: "error",
            message: "Every tool call needs `runner`, the id of an online Runner.",
          },
        },
      ]);
      expect(runner.frames.pending).toEqual([]);
    });

    it("cancels a running command and ends idle", async () => {
      h.model.script(
        callsTool("call_1", "run_command", { runner: runnerId, command: "sleep 600" }),
      );
      await send("wait");
      const call = await runner.next("call");
      runner.send({
        type: "output",
        id: call.id,
        stream: "stdout",
        chunk: "partial\n",
      });
      await events.next("tool_output");

      const cancelled = await h.api("alice", "POST", `/sessions/${sessionId}/cancel`);
      expect(cancelled.status).toBe(204);
      expect(await runner.next("cancel")).toEqual({ type: "cancel", id: call.id });
      await events.idle();

      expect(
        (await h.api("alice", "GET", `/sessions/${sessionId}`)).body.session.status,
      ).toBe("idle");
      expect(bodies(await entries())[2]).toEqual({
        kind: "tool_result",
        toolCallId: "call_1",
        runnerId,
        result: { outcome: "cancelled", text: "partial\n" },
      });
      expect(h.model.requests).toHaveLength(1);
      // The Runner's late result is ignored.
      runner.send({
        type: "result",
        id: call.id,
        result: { outcome: "cancelled", text: "" },
      });
    });

    it("cancelling while an approval waits refuses it", async () => {
      h.model.script(
        callsTool("call_1", "run_command", { runner: runnerId, ...GIT_LOG }),
      );
      await send("show commits");
      const call = await runner.next("call");
      runner.send({ type: "approval_required", id: call.id, reason: "ask mode" });
      await events.next("approval_requested");

      await h.api("alice", "POST", `/sessions/${sessionId}/cancel`);
      expect(await runner.next("approval")).toEqual({
        type: "approval",
        id: call.id,
        granted: false,
      });
      expect(await events.next("approval_resolved")).toEqual({
        type: "approval_resolved",
        toolCallId: "call_1",
        granted: false,
      });
      const view = (await h.api("alice", "GET", `/sessions/${sessionId}`)).body;
      expect(view.pendingApprovals).toEqual([]);
      expect(view.entries.at(-1).body.result).toEqual({ outcome: "refused" });
    });

    it("cancelling mid-stream keeps the partial answer", async () => {
      h.model.script(streamsUntilCancelled("Let me think"));
      await send("hmm");
      await events.next("text_delta");
      expect(
        (await h.api("alice", "POST", `/sessions/${sessionId}/cancel`)).status,
      ).toBe(204);
      expect(bodies(await entries())).toEqual([
        { kind: "user", text: "hmm" },
        { kind: "assistant", text: "Let me think", toolCalls: [] },
      ]);
    });

    it("refuses a second message while a task runs", async () => {
      h.model.script(streamsUntilCancelled("Working"));
      await send("first");
      await events.next("text_delta");
      const second = await h.api("alice", "POST", `/sessions/${sessionId}/messages`, {
        text: "second",
      });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe("session_busy");
      await h.api("alice", "POST", `/sessions/${sessionId}/cancel`);
      expect(bodies(await entries()).filter((body) => body.kind === "user")).toEqual([
        { kind: "user", text: "first" },
      ]);
    });

    it("reports a model failure and ends idle", async () => {
      h.model.script(async function* () {
        yield* [];
        throw new Error("Model request failed with HTTP 401: invalid key");
      });
      await send("hi");
      expect(await events.next("error")).toEqual({
        type: "error",
        message: "Model request failed with HTTP 401: invalid key",
      });
      await events.idle();
    });

    it("refuses a message before a model key is set", async () => {
      const bob = await h.createSession("bob");
      const response = await h.api("bob", "POST", `/sessions/${bob}/messages`, {
        text: "hi",
      });
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("model_not_configured");
    });
  });

  describe("session log", () => {
    it("compacts earlier context while preserving the tool group and original log", async () => {
      const earlier = "old context ".repeat(6_250);
      const output = "tool output ".repeat(4_100);
      h.model.script(says("Earlier response."));
      await send(earlier);
      await events.idle();
      const original = await entries();

      h.model.script(
        callsTool("call_long", "read_file", { runner: runnerId, path: "log.txt" }),
        says("Earlier task and its decisions."),
        says("Read the log."),
      );
      await send("Read log.txt.");
      const call = await runner.next("call");
      runner.send({
        type: "result",
        id: call.id,
        result: { outcome: "ok", text: output },
      });
      await events.idle();

      expect(h.model.requests[2]!.tools).toEqual([]);
      const context = h.model.requests[3]!.messages;
      expect(context[1]?.content).toContain("Earlier task and its decisions.");
      expect(context.some(({ content }) => content === earlier)).toBe(false);
      expect(context.slice(2).map(({ role }) => role)).toEqual(["assistant", "tool"]);
      expect(context.at(-1)).toEqual({
        role: "tool",
        toolCallId: "call_long",
        content: output,
      });
      const compacted = await entries();
      expect(compacted.slice(0, original.length)).toEqual(original);
      expect(compacted.at(-2)?.body).toMatchObject({ kind: "compaction" });
      expect(compacted.at(-1)?.parentId).toBe(compacted.at(-2)?.id);

      h.model.script(says("Continuing."));
      await send("Continue.");
      await events.idle();
      expect(h.model.requests[4]!.messages[1]?.content).toContain(
        "Earlier task and its decisions.",
      );
    });

    it("streams the same events to every open stream", async () => {
      const phone = await h.events("alice", sessionId);
      h.model.script(says("Hello."));
      await send("hi");
      for (const stream of [events, phone]) {
        expect(await stream.next("status")).toEqual({
          type: "status",
          status: "running",
        });
        expect((await stream.next("entry")).entry.body).toEqual({
          kind: "user",
          text: "hi",
        });
        expect(await stream.next("text_delta")).toEqual({
          type: "text_delta",
          text: "Hello.",
        });
        expect((await stream.next("entry")).entry.body).toEqual({
          kind: "assistant",
          text: "Hello.",
          toolCalls: [],
        });
        await stream.idle();
      }
    });

    it("returns the streamed entries on reload, from any device, and continues there", async () => {
      const phone = await h.events("alice", sessionId);
      h.model.script(
        callsTool("call_1", "read_file", { runner: runnerId, path: "README.md" }),
        says("It is a README."),
      );
      await send("read the readme");
      const call = await runner.next("call");
      runner.send({
        type: "result",
        id: call.id,
        result: { outcome: "ok", text: "# Prism" },
      });
      await events.idle();

      const streamed: SessionEntry[] = [];
      for (let index = 0; index < 4; index++)
        streamed.push((await phone.next("entry")).entry);
      expect(await entries()).toEqual(streamed);
      expect(streamed.map((entry) => entry.parentId)).toEqual([
        null,
        streamed[0]!.id,
        streamed[1]!.id,
        streamed[2]!.id,
      ]);

      // The phone continues the conversation; the model sees the whole history.
      h.model.script(says("You're welcome."));
      await send("thanks");
      await phone.idle();
      const history = h.model.requests.at(-1)!.messages.slice(1);
      expect(history.map((message) => message.role)).toEqual([
        "user",
        "assistant",
        "tool",
        "assistant",
        "user",
      ]);
      const summaries = (await h.api("alice", "GET", "/sessions")).body;
      expect(summaries).toEqual([
        expect.objectContaining({
          id: sessionId,
          title: "read the readme",
          status: "idle",
        }),
      ]);
    });

    it("sends reasoning back with the assistant turn it belongs to", async () => {
      h.model.script(async function* () {
        yield { type: "reasoning", text: "The user greets me." };
        yield { type: "text", text: "Hi." };
      });
      await send("hello");
      await events.idle();
      expect(bodies(await entries())[1]).toEqual({
        kind: "assistant",
        text: "Hi.",
        reasoning: "The user greets me.",
        toolCalls: [],
      });
      h.model.script(says("Sure."));
      await send("again");
      await events.idle();
      expect(h.model.requests[1]!.messages[2]).toEqual({
        role: "assistant",
        content: "Hi.",
        reasoning: "The user greets me.",
        toolCalls: [],
      });
    });
  });
});
