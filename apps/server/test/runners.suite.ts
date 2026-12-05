import { RunnerCloseCode } from "@prism/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SCOPE, type Harness, startServer, WEB_ORIGIN } from "./harness.ts";

let h: Harness;
describe("runners", () => {
  beforeEach(async () => {
    h = await startServer();
  });
  afterEach(async () => {
    await h.close();
  });

  const DESCRIPTION = {
    name: "desktop-pwsh",
    environment: "windows",
    shell: "powershell",
  };

  async function startDevice(): Promise<{ deviceCode: string; userCode: string }> {
    const started = await h.api(null, "POST", "/runner/device", {
      runner: DESCRIPTION,
    });
    expect(started.status).toBe(200);
    return started.body;
  }

  async function poll(deviceCode: string): Promise<{ status: string; token?: string }> {
    const response = await h.api(null, "POST", "/runner/device/token", { deviceCode });
    expect(response.status).toBe(200);
    return response.body;
  }

  describe("device flow", () => {
    it("binds a Runner to the approving user and issues its token once", async () => {
      const started = await h.api(null, "POST", "/runner/device", {
        runner: DESCRIPTION,
      });
      expect(started.status).toBe(200);
      const { deviceCode, userCode, verificationUrl, expiresInSeconds } = started.body;
      expect(verificationUrl).toBe(`${WEB_ORIGIN}/device?code=${userCode}`);
      expect(expiresInSeconds).toBe(600);

      expect(await poll(deviceCode)).toEqual({ status: "pending" });

      const approved = await h.api("alice", "POST", "/device/approve", { userCode });
      expect(approved.status).toBe(200);
      expect(approved.body.runner).toMatchObject({
        ...DESCRIPTION,
        online: false,
        scope: null,
        sandbox: null,
        approvalMode: "ask",
      });

      const issued = await poll(deviceCode);
      expect(issued).toEqual({
        status: "approved",
        runnerId: approved.body.runner.id,
        token: expect.any(String),
      });
      expect(await poll(deviceCode)).toEqual({ status: "expired" });

      // The issued token connects, and the Runner's hello brings it online.
      const runner = await h.connect(issued.token!);
      expect(await runner.hello()).toBe("ask");
      const listed = await h.api("alice", "GET", "/runners");
      expect(listed.body).toEqual([
        { ...approved.body.runner, online: true, scope: DEFAULT_SCOPE },
      ]);
    });

    it("accepts the user code in any case and without its dash", async () => {
      const { userCode } = await startDevice();
      const typed = userCode.replace("-", "").toLowerCase();
      expect(
        (await h.api("alice", "POST", "/device/approve", { userCode: typed })).status,
      ).toBe(200);
    });

    it("refuses a code that was already approved", async () => {
      const { userCode } = await startDevice();
      expect(
        (await h.api("alice", "POST", "/device/approve", { userCode })).status,
      ).toBe(200);
      const again = await h.api("bob", "POST", "/device/approve", { userCode });
      expect(again.status).toBe(404);
      expect(again.body.error.code).toBe("invalid_code");
      expect((await h.api("bob", "GET", "/runners")).body).toEqual([]);
    });

    it("expires an unapproved code", async () => {
      const { deviceCode, userCode } = await startDevice();
      h.advanceClock(10 * 60_000 + 1);
      expect(await poll(deviceCode)).toEqual({ status: "expired" });
      const late = await h.api("alice", "POST", "/device/approve", { userCode });
      expect(late.status).toBe(404);
      expect(late.body.error.code).toBe("invalid_code");
    });

    it("answers expired for an unknown device code", async () => {
      expect(await poll("not-a-device-code")).toEqual({ status: "expired" });
    });

    it("requires a signed-in user to approve", async () => {
      const { userCode } = await startDevice();
      expect((await h.api(null, "POST", "/device/approve", { userCode })).status).toBe(
        401,
      );
    });
  });

  describe("runner connection", () => {
    it("closes an unknown token with the revoked code", async () => {
      const runner = await h.connect("not-a-token");
      expect((await runner.closed).code).toBe(RunnerCloseCode.revoked);
    });

    it("revoking closes the live socket at once and refuses later connections", async () => {
      const { runnerId, token, runner } = await h.connectRunner("alice");

      expect((await h.api("alice", "DELETE", `/runners/${runnerId}`)).status).toBe(204);
      expect((await runner.closed).code).toBe(RunnerCloseCode.revoked);
      expect((await h.api("alice", "GET", "/runners")).body).toEqual([]);

      const again = await h.connect(token);
      expect((await again.closed).code).toBe(RunnerCloseCode.revoked);
      expect((await h.api("alice", "DELETE", `/runners/${runnerId}`)).status).toBe(404);
    });

    it("a second connection replaces the first", async () => {
      const { runnerId, token, runner: first } = await h.connectRunner("alice");
      const second = await h.connect(token);

      expect((await first.closed).code).toBe(RunnerCloseCode.replaced);
      expect(await second.hello()).toBe("ask");
      const [view] = (await h.api("alice", "GET", "/runners")).body;
      expect(view).toMatchObject({ id: runnerId, online: true });
    });

    it("is offline once the Runner disconnects", async () => {
      const { runner } = await h.connectRunner("alice");
      runner.close();
      await runner.closed;
      await expect
        .poll(async () => (await h.api("alice", "GET", "/runners")).body[0].online)
        .toBe(false);
    });

    it("pushes approval mode changes to the live Runner", async () => {
      const { runnerId, runner } = await h.connectRunner("alice");

      const patched = await h.api("alice", "PATCH", `/runners/${runnerId}`, {
        approvalMode: "auto",
      });
      expect(patched.status).toBe(200);
      expect(patched.body.approvalMode).toBe("auto");
      expect(await runner.next("set_approval_mode")).toEqual({
        type: "set_approval_mode",
        mode: "auto",
      });
    });

    it("starts a reconnecting Runner in its stored approval mode", async () => {
      const { runnerId, token, runner } = await h.connectRunner("alice");
      await h.api("alice", "PATCH", `/runners/${runnerId}`, { approvalMode: "auto" });
      runner.close();
      await runner.closed;
      expect(await (await h.connect(token)).hello()).toBe("auto");
    });

    it("refuses an approval mode the Server does not own", async () => {
      const { runnerId } = await h.connectRunner("alice");
      const patched = await h.api("alice", "PATCH", `/runners/${runnerId}`, {
        approvalMode: "full-access",
      });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("invalid_request");
    });

    it("closes a connection that sends an invalid frame", async () => {
      const { runner } = await h.connectRunner("alice");
      runner.send({ type: "result", id: "c1", result: { outcome: "maybe" } });
      expect((await runner.closed).code).toBe(RunnerCloseCode.protocolError);
    });

    it("closes a connection whose first frame is not hello", async () => {
      const { token } = await h.registerRunner("alice");
      const runner = await h.connect(token);
      runner.send({ type: "output", id: "c1", stream: "stdout", chunk: "x" });
      expect((await runner.closed).code).toBe(RunnerCloseCode.protocolError);
    });
  });
});
