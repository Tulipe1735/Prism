import type { IncomingMessage } from "node:http";
import { z } from "zod";

export const UserId = z.string().min(1).brand<"UserId">();
export type UserId = z.infer<typeof UserId>;

/** Resolves the signed-in user from a request; null when there is none. */
export type Authenticate = (request: IncomingMessage) => Promise<UserId | null>;

export function bearerToken(request: IncomingMessage): string | null {
  const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "");
  return match?.[1] ?? null;
}
