import type { ApiError } from "@prism/protocol";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { Authenticate, UserId } from "./auth.ts";
import { Buffer } from "node:buffer";
import { z } from "zod";

/** Ends a request with an `ApiError` body; `code` is what callers branch on. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function notFound(what: string): HttpError {
  return new HttpError(404, "not_found", `${what} not found.`);
}

export interface RequestContext {
  request: IncomingMessage;
  response: ServerResponse;
  params: Record<string, string>;
}

export interface UserContext extends RequestContext {
  userId: UserId;
}

/** A JSON reply, or null when the handler wrote the response itself (SSE). */
export type Reply = { status: number; body?: unknown } | null;

export interface Route<C> {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Segments starting with `:` capture a parameter. */
  path: string;
  handle: (context: C) => Promise<Reply>;
}

const MAX_BODY_BYTES = 1_000_000;

/** Reads a JSON body and parses it with a protocol schema. */
export async function readJson<T>(
  request: IncomingMessage,
  schema: z.ZodType<T>,
): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES)
      throw new HttpError(413, "too_large", "Request body is too large.");
    chunks.push(chunk);
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_request", "Request body is not JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success)
    throw new HttpError(400, "invalid_request", z.prettifyError(parsed.error));
  return parsed.data;
}

/**
 * Serves the workbench API. Public routes serve account entry and the Runner's device flow.
 * Every other route requires `authenticate` to resolve a user.
 */
export function createRequestListener(options: {
  webOrigin: string;
  authenticate: Authenticate;
  publicRoutes: Route<RequestContext>[];
  userRoutes: Route<UserContext>[];
}): RequestListener {
  return (request, response) => {
    response.setHeader("access-control-allow-origin", options.webOrigin);
    response.setHeader("vary", "origin");
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE",
        "access-control-allow-headers": "authorization, content-type",
        "access-control-max-age": "600",
      });
      response.end();
      return;
    }
    void serve(options, request, response).catch((error: unknown) => {
      if (!(error instanceof HttpError)) console.error(error);
      const failure =
        error instanceof HttpError
          ? error
          : new HttpError(500, "internal", "Internal server error.");
      if (response.headersSent) {
        response.end();
        return;
      }
      const body: ApiError = {
        error: { code: failure.code, message: failure.message },
      };
      sendJson(response, failure.status, body);
    });
  };
}

async function serve(
  options: Parameters<typeof createRequestListener>[0],
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const publicMatch = findRoute(options.publicRoutes, request.method, path);
  let reply: Reply;
  if (publicMatch !== null) {
    reply = await publicMatch.route.handle({
      request,
      response,
      params: publicMatch.params,
    });
  } else {
    const userId = await options.authenticate(request);
    if (userId === null) throw new HttpError(401, "unauthorized", "Sign in first.");
    const match = findRoute(options.userRoutes, request.method, path);
    if (match === null) throw notFound("Route");
    reply = await match.route.handle({
      request,
      response,
      params: match.params,
      userId,
    });
  }
  if (reply !== null) sendJson(response, reply.status, reply.body);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  response
    .writeHead(status, { "content-type": "application/json" })
    .end(JSON.stringify(body));
}

function findRoute<C>(
  routes: Route<C>[],
  method: string | undefined,
  path: string,
): { route: Route<C>; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method) continue;
    const params = matchPath(route.path, path);
    if (params !== null) return { route, params };
  }
  return null;
}

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (const [index, segment] of want.entries()) {
    const value = got[index] ?? "";
    if (segment.startsWith(":")) {
      if (value === "") return null;
      try {
        params[segment.slice(1)] = decodeURIComponent(value);
      } catch {
        return null;
      }
    } else if (segment !== value) {
      return null;
    }
  }
  return params;
}
