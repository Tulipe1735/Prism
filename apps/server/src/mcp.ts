import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { Buffer } from "node:buffer";
import type { UserId } from "./auth.ts";
import type { Db } from "./db.ts";
import type { Route, UserContext } from "./http.ts";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  AddMcpConnection,
  FinishMcpOAuth,
  McpConnection,
  McpConnectionId,
} from "@prism/protocol";
import { HttpError, notFound, readJson } from "./http.ts";
import { hashToken, open, randomToken, seal } from "./secrets.ts";
import { publicFetch } from "./web/fetch.ts";

interface Row extends McpConnection {
  user_id: UserId;
  sealed_state: string;
}

interface Credentials {
  bearer?: string;
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
  discovery?: OAuthDiscoveryState;
}

const PUBLIC_COLUMNS = "id, name, url, auth, connected";

export class RemoteMcp {
  readonly #db: Db;
  readonly #key: Buffer;
  readonly #redirect: URL;
  readonly #fetch: FetchLike;
  readonly #operations = new Map<string, Promise<void>>();

  constructor(db: Db, key: Buffer, webOrigin: string, fetch: FetchLike = publicFetch) {
    this.#db = db;
    this.#key = key;
    this.#redirect = new URL("/mcp/callback", webOrigin);
    this.#fetch = fetch;
  }

  async list(userId: UserId): Promise<McpConnection[]> {
    const { rows } = await this.#db.query(
      `select ${PUBLIC_COLUMNS} from mcp_connections where user_id = $1 order by name, id`,
      [userId],
    );
    return rows.map((row) => McpConnection.parse(row));
  }

  async add(userId: UserId, input: AddMcpConnection): Promise<McpConnection> {
    const url = new URL(input.url);
    if (url.username || url.password || url.hash)
      throw new HttpError(400, "invalid_url", "Enter an HTTPS MCP endpoint.");
    const id = randomUUID();
    const state: Credentials = input.auth === "bearer" ? { bearer: input.token } : {};
    const {
      rows: [row],
    } = await this.#db.query(
      `insert into mcp_connections (id, user_id, name, url, auth, sealed_state)
       values ($1, $2, $3, $4, $5, $6) returning ${PUBLIC_COLUMNS}`,
      [
        id,
        userId,
        input.name,
        url.href,
        input.auth,
        seal(this.#key, `${userId}:${id}`, JSON.stringify(state)),
      ],
    );
    return McpConnection.parse(row);
  }

  async delete(userId: UserId, id: string): Promise<void> {
    const { rows } = await this.#db.query(
      "delete from mcp_connections where user_id = $1 and id = $2 returning id",
      [userId, id],
    );
    if (!rows.length) throw notFound("MCP connection");
  }

  async #find(userId: UserId, id: string): Promise<Row> {
    const {
      rows: [row],
    } = await this.#db.query<Row>(
      "select * from mcp_connections where user_id = $1 and id = $2",
      [userId, id],
    );
    if (!row) throw notFound("MCP connection");
    return row;
  }

  async begin(userId: UserId, id: string): Promise<string> {
    return this.#serialize(id, () => this.#begin(userId, id));
  }

  async #begin(userId: UserId, id: string): Promise<string> {
    const row = await this.#find(userId, id);
    if (row.auth !== "oauth")
      throw new HttpError(400, "invalid_auth", "This connection uses a bearer token.");
    const nonce = randomToken();
    await this.#db.query(
      `update mcp_connections set oauth_state_hash = $3, oauth_expires_at = now() + interval '10 minutes'
       where user_id = $1 and id = $2`,
      [userId, id, hashToken(nonce)],
    );
    let authorizationUrl: URL | undefined;
    const provider = this.#provider(row, {
      state: () => nonce,
      redirectToAuthorization: (url) => {
        authorizationUrl = url;
      },
    });
    const client = new Client({ name: "Prism", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(row.url), {
          authProvider: provider,
          fetch: this.#fetch,
        }),
        { timeout: 25_000 },
      );
      await this.#connected(row, true);
    } catch (error) {
      if (authorizationUrl === undefined) throw error;
    } finally {
      await client.close();
    }
    if (authorizationUrl && authorizationUrl.protocol !== "https:")
      throw new Error("OAuth authorization requires HTTPS.");
    return authorizationUrl?.href ?? new URL("/", this.#redirect).href;
  }

  async finish(userId: UserId, state: string, code: string): Promise<void> {
    const digest = hashToken(state);
    const {
      rows: [match],
    } = await this.#db.query<{ id: string }>(
      "select id from mcp_connections where user_id = $1 and oauth_state_hash = $2",
      [userId, digest],
    );
    if (!match) throw invalidState();
    await this.#serialize(match.id, () => this.#finish(userId, digest, code));
  }

  async #finish(userId: UserId, digest: string, code: string): Promise<void> {
    const {
      rows: [row],
    } = await this.#db.query<Row>(
      `update mcp_connections set oauth_state_hash = null, oauth_expires_at = null
       where user_id = $1 and oauth_state_hash = $2 and oauth_expires_at > now() returning *`,
      [userId, digest],
    );
    if (!row) throw invalidState();
    const transport = new StreamableHTTPClientTransport(new URL(row.url), {
      authProvider: this.#provider(row),
      fetch: this.#fetch,
    });
    await transport.finishAuth(code);
    await this.#connected(row, true);
  }

  async tools(userId: UserId, id: string, signal: AbortSignal): Promise<unknown[]> {
    return this.#serialize(id, async () =>
      this.#withClient(await this.#find(userId, id), signal, async (client) => {
        const result = await client.listTools(undefined, { signal, timeout: 25_000 });
        return result.tools;
      }),
    );
  }

  async call(
    userId: UserId,
    id: string,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    return this.#serialize(id, async () =>
      this.#withClient(await this.#find(userId, id), signal, (client) =>
        client.callTool({ name, arguments: args }, undefined, {
          signal,
          timeout: 25_000,
        }),
      ),
    );
  }

  /** Serialize SDK operations so two requests cannot rotate the same refresh token. */
  async #serialize<T>(id: string, run: () => Promise<T>): Promise<T> {
    const result = (this.#operations.get(id) ?? Promise.resolve()).then(run);
    const tail = result.then(
      () => {},
      () => {},
    );
    this.#operations.set(id, tail);
    try {
      return await result;
    } finally {
      if (this.#operations.get(id) === tail) this.#operations.delete(id);
    }
  }

  async #withClient<T>(
    row: Row,
    signal: AbortSignal,
    run: (client: Client) => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    const credentials = this.#credentials(row);
    if (row.auth === "oauth" && !credentials.tokens)
      throw new HttpError(
        409,
        "mcp_unauthorized",
        "Authorize this MCP connection from Settings.",
      );
    const transport = new StreamableHTTPClientTransport(new URL(row.url), {
      fetch: this.#fetch,
      ...(row.auth === "oauth"
        ? { authProvider: this.#provider(row) }
        : {
            requestInit: { headers: { authorization: `Bearer ${credentials.bearer}` } },
          }),
    });
    const client = new Client({ name: "Prism", version: "0.1.0" });
    try {
      await client.connect(transport, { signal, timeout: 25_000 });
      const result = await run(client);
      if (!row.connected) await this.#connected(row, true);
      return result;
    } catch (error) {
      if (row.connected && !signal.aborted) await this.#connected(row, false);
      throw error;
    } finally {
      await client.close();
    }
  }

  async #connected(row: Row, connected: boolean): Promise<void> {
    await this.#db.query(
      "update mcp_connections set connected = $3 where user_id = $1 and id = $2",
      [row.user_id, row.id, connected],
    );
  }

  #credentials(row: Row): Credentials {
    return JSON.parse(
      open(this.#key, `${row.user_id}:${row.id}`, row.sealed_state),
    ) as Credentials;
  }

  #provider(
    row: Row,
    override: Partial<OAuthClientProvider> = {},
  ): OAuthClientProvider {
    const values = this.#credentials(row);
    const save = async (): Promise<void> => {
      await this.#db.query(
        "update mcp_connections set sealed_state = $3 where user_id = $1 and id = $2",
        [
          row.user_id,
          row.id,
          seal(this.#key, `${row.user_id}:${row.id}`, JSON.stringify(values)),
        ],
      );
    };
    return {
      redirectUrl: this.#redirect,
      clientMetadata: {
        client_name: "Prism",
        redirect_uris: [this.#redirect.href],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      clientInformation: () => values.client,
      saveClientInformation: async (client) => {
        values.client = client;
        await save();
      },
      tokens: () => values.tokens,
      saveTokens: async (tokens) => {
        values.tokens = tokens;
        await save();
      },
      redirectToAuthorization: () => {
        throw new Error("Authorize this MCP connection from Settings.");
      },
      saveCodeVerifier: async (verifier) => {
        if (!override.redirectToAuthorization)
          throw new Error("Authorize this MCP connection from Settings.");
        values.verifier = verifier;
        await save();
      },
      codeVerifier: () => {
        if (!values.verifier) throw new Error("Missing OAuth code verifier.");
        return values.verifier;
      },
      discoveryState: () => values.discovery,
      saveDiscoveryState: async (discovery) => {
        values.discovery = discovery;
        await save();
      },
      ...override,
    };
  }
}

function invalidState(): HttpError {
  return new HttpError(
    400,
    "invalid_state",
    "OAuth request expired or was already completed.",
  );
}

async function mcpRequest<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // Provider messages can include credentials or response data.
    throw new HttpError(
      502,
      "mcp_connection_failed",
      "Could not connect to the MCP server. Check the URL and authorization.",
    );
  }
}

export function mcpRoutes(mcp: RemoteMcp): Route<UserContext>[] {
  return [
    {
      method: "GET",
      path: "/mcp",
      handle: async ({ userId }) => ({ status: 200, body: await mcp.list(userId) }),
    },
    {
      method: "POST",
      path: "/mcp",
      handle: async ({ userId, request }) => ({
        status: 201,
        body: await mcp.add(userId, await readJson(request, AddMcpConnection)),
      }),
    },
    {
      method: "POST",
      path: "/mcp/:id/authorize",
      handle: async ({ userId, params }) => ({
        status: 200,
        body: {
          authorizationUrl: await mcpRequest(() =>
            mcp.begin(userId, McpConnectionId.parse(params.id)),
          ),
        },
      }),
    },
    {
      method: "POST",
      path: "/mcp/complete",
      handle: async ({ userId, request }) => {
        const { state, code } = await readJson(request, FinishMcpOAuth);
        await mcpRequest(() => mcp.finish(userId, state, code));
        return { status: 204 };
      },
    },
    {
      method: "POST",
      path: "/mcp/:id/check",
      handle: async ({ userId, params }) => {
        const tools = await mcpRequest(() =>
          mcp.tools(
            userId,
            McpConnectionId.parse(params.id),
            AbortSignal.timeout(25_000),
          ),
        );
        return {
          status: 200,
          body: tools.map((tool) => (tool as { name: string }).name),
        };
      },
    },
    {
      method: "DELETE",
      path: "/mcp/:id",
      handle: async ({ userId, params }) => {
        await mcp.delete(userId, McpConnectionId.parse(params.id));
        return { status: 204 };
      },
    },
  ];
}
