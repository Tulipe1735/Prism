import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Harness, MODEL_KEY, startServer, WEB_ORIGIN } from "./harness.ts";

let h: Harness;
describe("settings", () => {
  beforeEach(async () => {
    h = await startServer();
  });
  afterEach(async () => {
    await h.close();
  });

  const SETTINGS = { baseUrl: "https://api.deepseek.com", model: "deepseek-flash" };

  describe("model settings", () => {
    it("is empty until the user saves it", async () => {
      expect((await h.api("alice", "GET", "/settings/model")).body).toEqual({
        baseUrl: null,
        model: null,
        keySet: false,
      });
    });

    it("stores the key sealed and never returns it", async () => {
      const saved = await h.api("alice", "PUT", "/settings/model", {
        ...SETTINGS,
        apiKey: MODEL_KEY,
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual({ ...SETTINGS, keySet: true });
      expect((await h.api("alice", "GET", "/settings/model")).body).toEqual({
        ...SETTINGS,
        keySet: true,
      });

      const { rows } = await h.db.query("select * from model_settings");
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain(MODEL_KEY);
      expect(JSON.stringify(rows)).not.toContain(
        Buffer.from(MODEL_KEY).toString("base64"),
      );
    });

    it("keeps the stored key when an update omits it", async () => {
      await h.api("alice", "PUT", "/settings/model", {
        ...SETTINGS,
        apiKey: MODEL_KEY,
      });
      const updated = await h.api("alice", "PUT", "/settings/model", {
        ...SETTINGS,
        model: "deepseek-pro",
      });
      expect(updated.body).toEqual({
        ...SETTINGS,
        model: "deepseek-pro",
        keySet: true,
      });
    });

    it("rejects a base URL that is not a URL", async () => {
      const response = await h.api("alice", "PUT", "/settings/model", {
        baseUrl: "not a url",
        model: "m",
      });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("invalid_request");
    });

    it("belongs to one user", async () => {
      await h.api("alice", "PUT", "/settings/model", {
        ...SETTINGS,
        apiKey: MODEL_KEY,
      });
      expect((await h.api("bob", "GET", "/settings/model")).body.keySet).toBe(false);
    });
  });

  describe("http", () => {
    it("requires a signed-in user", async () => {
      const response = await h.api(null, "GET", "/settings/model");
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("unauthorized");
    });

    it("answers CORS preflight for the workbench origin", async () => {
      const response = await fetch(`${h.url}/sessions`, { method: "OPTIONS" });
      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe(WEB_ORIGIN);
      expect(response.headers.get("access-control-allow-headers")).toContain(
        "authorization",
      );
    });

    it("rejects a body that is not JSON", async () => {
      const response = await fetch(`${h.url}/settings/model`, {
        method: "PUT",
        headers: { authorization: `Bearer ${h.user("alice").token}` },
        body: "{",
      });
      expect(response.status).toBe(400);
    });

    it("answers 404 for an unknown route", async () => {
      expect((await h.api("alice", "GET", "/nope")).status).toBe(404);
    });
  });
});
