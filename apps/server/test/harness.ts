import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { createApp } from "../src/app.ts";
import { bearerToken, UserId } from "../src/auth.ts";
import { migrate } from "../src/db.ts";

export const WEB_ORIGIN = "https://prism.test";
export const MODEL_KEY = "sk-test-0123456789abcdef";

let shared: Promise<PGlite> | undefined;

/** The one migrated database. Its first start takes seconds. */
export async function database(): Promise<PGlite> {
  shared ??= (async () => {
    const db = new PGlite();
    await migrate(db);
    return db;
  })();
  return shared;
}

export interface ApiResponse {
  status: number;
  // Tests read whatever the route returned.
  body: any;
}

export interface Harness {
  url: string;
  db: PGlite;
  api: (
    user: string | null,
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<ApiResponse>;
  close: () => Promise<void>;
}

export async function startServer(): Promise<Harness> {
  const db = await database();
  await db.query("truncate entries, sessions, model_settings, device_codes, runners");
  const app = createApp({
    db,
    // The bearer token is the user id.
    authenticate: async (request) => {
      const token = bearerToken(request);
      return token === null ? null : UserId.parse(token);
    },
    webOrigin: WEB_ORIGIN,
    secretKey: randomBytes(32),
  });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  const api: Harness["api"] = async (user, method, path, body) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(user === null ? {} : { authorization: `Bearer ${user}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    };
  };

  return {
    url,
    db,
    api,
    close: async () => {
      app.close();
    },
  };
}
