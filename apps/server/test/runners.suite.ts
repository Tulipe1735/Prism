import { createHash } from "node:crypto";
import {
  type RunnerCliReport,
  RunnerCloseCode,
  RunnerView,
  SkillView,
} from "@prism/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  database,
  DEFAULT_SCOPE,
  type Harness,
  says,
  startServer,
  WEB_ORIGIN,
} from "./harness.ts";

const CLI = "cli-anything-demo";
const SKILL_TEXT =
  "---\nname: cli-anything-demo\ndescription: >-\n  Demo CLI workflow\n---\n\nUse the local demo CLI.\n";
const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

function cliSkill(text: string, path = `/venv/bin/${CLI}`): RunnerCliReport[number] {
  return {
    name: CLI,
    path,
    skill: { status: "available", text, sha256: sha256(text) },
  };
}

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

  describe("CLI-Anything reports and skills", () => {
    async function listed(): Promise<RunnerView> {
      return RunnerView.array().parse(
        (await h.api("alice", "GET", "/runners")).body,
      )[0]!;
    }

    it("exposes only account-owned CLI status to the Workbench and Agent", async () => {
      const { runner, runnerId, token } = await h.connectRunner("alice");
      const { path } = cliSkill(SKILL_TEXT);
      runner.send({ type: "cli_anything", clis: [cliSkill(SKILL_TEXT)] });
      await expect
        .poll(async () => (await listed()).clis)
        .toEqual([
          { name: CLI, path, skill: { status: "available" }, imported: false },
        ]);
      const response = await h.api("alice", "GET", "/runners");
      expect(response.body[0].clis[0].skill).toEqual({ status: "available" });
      expect((await h.api("bob", "GET", "/runners")).body).toEqual([]);
      const foreign = await h.api(
        "bob",
        "POST",
        `/runners/${runnerId}/cli-anything/${CLI}/import`,
      );
      expect(foreign.status).toBe(404);
      expect(foreign.body.error.code).toBe("not_found");
      expect((await h.api("bob", "GET", "/skills")).body).toEqual([]);

      await h.setModel("alice");
      const sessionId = await h.createSession("alice");
      const events = await h.events("alice", sessionId);
      h.model.script(says("The Runner has a CLI."));
      expect(
        (
          await h.api("alice", "POST", `/sessions/${sessionId}/messages`, {
            text: "List CLIs.",
          })
        ).status,
      ).toBe(202);
      await events.idle();
      const prompt = h.model.requests[0]?.messages[0]?.content;
      expect(prompt).toContain(`${runnerId}; name:`);
      expect(prompt).toContain(`CLI-Anything: [{"name":"${CLI}","imported":false}]`);
      expect(prompt).not.toContain(SKILL_TEXT);
      expect(prompt).not.toContain(path);

      const reconnected = await h.connect(token);
      await runner.closed;
      await reconnected.hello();
      expect((await listed()).clis).toEqual([]);
      reconnected.send({ type: "cli_anything", clis: [cliSkill(SKILL_TEXT)] });
      await expect.poll(async () => (await listed()).clis.length).toBe(1);
      reconnected.close();
      await reconnected.closed;
      await expect
        .poll(async () => await listed())
        .toMatchObject({ online: false, clis: [] });
    });

    it("imports once, refreshes changed text and keeps the skill after uninstall or disconnect", async () => {
      const { runner, runnerId } = await h.connectRunner("alice");
      const install = `/runners/${runnerId}/cli-anything/${CLI}/import`;
      const report = async (text: string, path: string): Promise<void> => {
        runner.send({ type: "cli_anything", clis: [cliSkill(text, path)] });
        await expect.poll(async () => (await listed()).clis[0]?.path).toBe(path);
      };

      expect((await h.api("alice", "POST", install)).body.error.code).toBe(
        "runner_cli_missing",
      );
      await report("Missing frontmatter", "/broken/cli-anything-demo");
      const invalid = await h.api("alice", "POST", install);
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe("runner_cli_skill_invalid");
      await report(SKILL_TEXT, "/venv/bin/cli-anything-demo");

      const imported = await h.api("alice", "POST", install);
      expect(imported.status).toBe(201);
      const skill = SkillView.parse(imported.body);
      expect(skill).toMatchObject({
        name: CLI,
        description: "Demo CLI workflow",
        enabled: true,
        contentHash: sha256(SKILL_TEXT),
        source: { type: "runner", runnerId, cliName: CLI, sha256: sha256(SKILL_TEXT) },
      });
      expect((await h.api("alice", "GET", "/skills")).body).toEqual([skill]);
      expect((await listed()).clis[0]?.imported).toBe(true);

      const refresh = `/skills/${skill.id}/refresh`;
      const db = await database();
      const stored = async (): Promise<{
        version: string;
        files: Record<string, string>;
      }> =>
        (
          await db.query<{ version: string; files: Record<string, string> }>(
            "select xmin::text as version, files from skills where id = $1",
            [skill.id],
          )
        ).rows[0]!;
      const original = await stored();
      expect(Object.keys(original.files)).toEqual(["SKILL.md"]);
      expect((await h.api("alice", "POST", refresh)).body).toEqual(skill);
      expect(await stored()).toEqual(original);

      const changed = SKILL_TEXT.replace("Demo CLI workflow", "Updated demo workflow");
      await report(changed, "/updated/bin/cli-anything-demo");
      expect((await h.api("alice", "POST", install)).body).toEqual(skill);
      const updated = await h.api("alice", "POST", refresh);
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({
        id: skill.id,
        description: "Updated demo workflow",
        contentHash: sha256(changed),
        source: { type: "runner", runnerId, cliName: CLI, sha256: sha256(changed) },
      });
      expect((await stored()).files).not.toEqual(original.files);

      runner.send({ type: "cli_anything", clis: [] });
      await expect.poll(async () => (await listed()).clis).toEqual([]);
      const missing = await h.api("alice", "POST", refresh);
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe("runner_cli_missing");
      runner.close();
      await runner.closed;
      await expect.poll(async () => (await listed()).online).toBe(false);
      for (const endpoint of [install, refresh]) {
        const offline = await h.api("alice", "POST", endpoint);
        expect(offline.status).toBe(409);
        expect(offline.body.error.code).toBe("runner_offline");
      }
      expect((await h.api("alice", "GET", "/skills")).body).toEqual([updated.body]);
    });

    it("returns an error for a missing package skill and rejects a forged hash", async () => {
      const { runner, runnerId } = await h.connectRunner("alice");
      const { name, path } = cliSkill(SKILL_TEXT);
      runner.send({
        type: "cli_anything",
        clis: [{ name, path, skill: { status: "missing", reason: "skill-not-found" } }],
      });
      await expect
        .poll(async () => (await listed()).clis[0]?.skill.status)
        .toBe("missing");
      const missing = await h.api(
        "alice",
        "POST",
        `/runners/${runnerId}/cli-anything/${CLI}/import`,
      );
      expect(missing.status).toBe(422);
      expect(missing.body.error.code).toBe("runner_cli_skill_missing");
      runner.send({
        type: "cli_anything",
        clis: [
          {
            name,
            path,
            skill: { status: "available", text: SKILL_TEXT, sha256: "a".repeat(64) },
          },
        ],
      });
      expect((await runner.closed).code).toBe(RunnerCloseCode.protocolError);
    });
  });
});
