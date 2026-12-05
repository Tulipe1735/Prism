import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserId } from "../src/auth.ts";
import { RemoteMcp } from "../src/mcp.ts";
import { callsTool, type Harness, says, startServer } from "./harness.ts";

let h: Harness;
const commit = "a".repeat(40);

describe("M2 account tools", () => {
  beforeEach(async () => {
    h = await startServer();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await h.close();
  });

  it("installs a selected GitHub skill, loads it in the agent, and isolates accounts", async () => {
    const tar = pack();
    tar.entry(
      { name: "fixture/notes/SKILL.md" },
      "---\nname: notes\ndescription: Summarize a reading.\n---\nCheck sources.\n",
    );
    tar.entry(
      { name: "fixture/other/SKILL.md" },
      "---\nname: other\ndescription: Another skill.\n---\nUnused.\n",
    );
    const chunks: Buffer[] = [];
    const ended = once(tar, "end");
    tar.on("data", (chunk: Buffer) => chunks.push(chunk));
    tar.finalize();
    await ended;
    const archive = gzipSync(Buffer.concat(chunks));
    const original = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);
        if (url.hostname === "codeload.github.com") {
          expect(url.pathname).toEqual(`/example/repo/tar.gz/${commit}`);
          return new Response(new Uint8Array(archive));
        }
        if (url.hostname === "api.github.com")
          return Response.json(
            url.pathname.endsWith("/commits/main")
              ? { sha: commit }
              : { default_branch: "main" },
          );
        return original(input, init);
      }),
    );
    const discovered = await h.api("alice", "POST", "/skills/discover", {
      source: "example/repo",
    });
    expect(discovered.status).toBe(200);
    expect(discovered.body.skills.map((skill: { name: string }) => skill.name)).toEqual(
      ["notes", "other"],
    );
    const installed = await h.api("alice", "POST", "/skills", {
      source: discovered.body.source,
      directories: ["notes"],
    });
    expect(installed.status).toBe(201);
    expect(installed.body).toHaveLength(1);
    const id = installed.body[0].id as string;
    expect((await h.api("bob", "GET", "/skills")).body).toEqual([]);
    expect(
      (await h.api("bob", "PATCH", `/skills/${id}`, { enabled: false })).status,
    ).toBe(404);

    const session = await h.createSession("alice");
    await h.setModel("alice");
    const events = await h.events("alice", session);
    h.model.script(
      callsTool("load_notes", "load_skill", { name: "notes" }),
      says("Loaded."),
    );
    expect(
      (
        await h.api("alice", "POST", `/sessions/${session}/messages`, {
          text: "Use the note skill.",
        })
      ).status,
    ).toBe(202);
    await events.idle();
    expect(h.model.requests[0]?.messages[0]?.content).toContain("Summarize a reading.");
    expect(h.model.requests[1]?.messages.at(-1)?.content).toContain("Check sources.");
  });

  it("seals MCP bearer credentials and refuses access from another account", async () => {
    const token = "mcp-secret-fixture";
    const added = await h.api("alice", "POST", "/mcp", {
      name: "Fixture",
      url: "https://127.0.0.1/mcp",
      auth: "bearer",
      token,
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({
      name: "Fixture",
      auth: "bearer",
      connected: false,
    });
    expect(JSON.stringify(added.body)).not.toContain(token);
    const id = added.body.id as string;
    expect((await h.api("bob", "POST", `/mcp/${id}/check`)).status).toBe(404);
    expect((await h.api("alice", "POST", `/mcp/${id}/check`)).status).toBe(502);
    expect((await h.api("bob", "GET", "/mcp")).body).toEqual([]);
    const { rows } = await h.db.query<{ sealed_state: string }>(
      "select sealed_state from mcp_connections",
    );
    expect(rows[0]?.sealed_state).toBeTruthy();
    expect(rows[0]?.sealed_state).not.toContain(token);
  });

  it("pins npm discovery to an exact version, checks integrity, and updates the tag on request", async () => {
    async function archive(version: string): Promise<Uint8Array> {
      const tar = pack();
      tar.entry(
        { name: "package/skills/notes/SKILL.md" },
        `---\nname: npm-notes\ndescription: Notes ${version}.\n---\nWrite notes.\n`,
      );
      const chunks: Buffer[] = [];
      const ended = once(tar, "end");
      tar.on("data", (chunk: Buffer) => chunks.push(chunk));
      tar.finalize();
      await ended;
      return new Uint8Array(gzipSync(Buffer.concat(chunks)));
    }
    const archives = new Map([
      ["1.0.0", await archive("1.0.0")],
      ["1.1.0", await archive("1.1.0")],
    ]);
    let latest = "1.0.0";
    let tampered = false;
    const original = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);
        if (url.origin !== "https://registry.npmjs.org") return original(input, init);
        if (url.pathname.endsWith(".tgz")) {
          const version = /notes-(.+)\.tgz$/.exec(url.pathname)![1]!;
          return new Response(archives.get(tampered ? "1.1.0" : version));
        }
        const selector = url.pathname.split("/").at(-1)!;
        const version = selector === "latest" ? latest : selector;
        return Response.json({
          name: "@example/notes",
          version,
          dist: {
            integrity: `sha512-${createHash("sha512").update(archives.get(version)!).digest("base64")}`,
            tarball: `https://registry.npmjs.org/@example/notes/-/notes-${version}.tgz`,
          },
        });
      }),
    );
    const discovered = await h.api("alice", "POST", "/skills/discover", {
      source: "https://npmx.dev/package/@example/notes",
    });
    expect(discovered.status).toBe(200);
    expect(discovered.body.source).toMatchObject({
      packageName: "@example/notes",
      version: "1.0.0",
      selector: "latest",
    });
    expect(discovered.body.skills[0]).toMatchObject({ directory: "skills/notes" });
    latest = "1.1.0";
    const request = { source: discovered.body.source, directories: ["skills/notes"] };
    tampered = true;
    expect((await h.api("alice", "POST", "/skills", request)).status).toBe(422);
    expect((await h.api("alice", "GET", "/skills")).body).toEqual([]);
    tampered = false;
    const installed = await h.api("alice", "POST", "/skills", request);
    expect(installed.status).toBe(201);
    expect(installed.body[0].source.version).toBe("1.0.0");
    const refreshed = await h.api(
      "alice",
      "POST",
      `/skills/${installed.body[0].id}/refresh`,
    );
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.source.version).toBe("1.1.0");
  });

  it("binds OAuth state to its user and refreshes an expired MCP token", async () => {
    const origin = "https://fixture.example";
    const endpoint = `${origin}/mcp`;
    let refreshes = 0;
    const mcp = new RemoteMcp(
      h.db,
      randomBytes(32),
      "https://prism.test",
      async (input, init) => {
        const url = new URL(input);
        if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
          return Response.json({ resource: endpoint, authorization_servers: [origin] });
        }
        if (url.pathname === "/.well-known/oauth-authorization-server") {
          return Response.json({
            issuer: origin,
            authorization_endpoint: `${origin}/authorize`,
            token_endpoint: `${origin}/token`,
            registration_endpoint: `${origin}/register`,
            response_types_supported: ["code"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
          });
        }
        if (url.pathname === "/register")
          return Response.json({
            ...JSON.parse(String(init?.body)),
            client_id: "fixture-client",
          });
        if (url.pathname === "/token") {
          const form = new URLSearchParams(String(init?.body));
          const refresh = form.get("grant_type") === "refresh_token";
          if (refresh) {
            expect(form.get("refresh_token")).toBe("refresh-me");
            refreshes++;
          } else {
            expect(form.get("code")).toBe("fixture-code");
            expect(form.get("code_verifier")).toBeTruthy();
          }
          return Response.json({
            access_token: refresh ? "new" : "expired",
            token_type: "Bearer",
            refresh_token: "refresh-me",
          });
        }
        if (new Headers(init?.headers).get("authorization") !== "Bearer new")
          return new Response(null, {
            status: 401,
            headers: {
              "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
            },
          });
        if (init?.method !== "POST") return new Response(null, { status: 405 });
        const rpc = JSON.parse(String(init.body));
        if (rpc.id === undefined) return new Response(null, { status: 202 });
        const result =
          rpc.method === "initialize"
            ? {
                protocolVersion: rpc.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: "fixture", version: "1" },
              }
            : rpc.method === "tools/list"
              ? {
                  tools: [{ name: "notes", inputSchema: { type: "object" } }],
                }
              : { content: [{ type: "text", text: "note saved" }] };
        return Response.json({ jsonrpc: "2.0", id: rpc.id, result });
      },
    );
    const alice = UserId.parse("alice");
    const bob = UserId.parse("bob");
    const { id } = await mcp.add(alice, {
      name: "Fixture",
      url: endpoint,
      auth: "oauth",
    });
    const url = new URL(await mcp.begin(alice, id));
    expect(url.pathname).toBe("/authorize");
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
    const state = url.searchParams.get("state")!;
    await expect(mcp.finish(bob, state, "fixture-code")).rejects.toMatchObject({
      code: "invalid_state",
    });
    await mcp.finish(alice, state, "fixture-code");
    await expect(mcp.finish(alice, state, "fixture-code")).rejects.toMatchObject({
      code: "invalid_state",
    });
    const signal = AbortSignal.timeout(5_000);
    await expect(mcp.tools(alice, id, signal)).resolves.toMatchObject([
      { name: "notes" },
    ]);
    await expect(mcp.call(alice, id, "notes", {}, signal)).resolves.toMatchObject({
      content: [{ text: "note saved" }],
    });
    expect(refreshes).toBe(1);
  });
});
