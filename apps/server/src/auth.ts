import type { IncomingMessage } from "node:http";
import { verifyToken } from "@clerk/backend";
import { z } from "zod";

export const UserId = z.string().min(1).brand<"UserId">();
export type UserId = z.infer<typeof UserId>;

/** Resolves the signed-in user from a request; null when there is none. */
export type Authenticate = (request: IncomingMessage) => Promise<UserId | null>;

export function bearerToken(request: IncomingMessage): string | null {
  const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "");
  return match?.[1] ?? null;
}

/** Verifies the Clerk session token the workbench sends as a bearer header. */
export function clerkAuthenticate(options: {
  secretKey: string;
  webOrigin: string;
}): Authenticate {
  return async (request) => {
    const token = bearerToken(request);
    if (token === null) return null;
    try {
      const payload = await verifyToken(token, {
        secretKey: options.secretKey,
        authorizedParties: [options.webOrigin],
      });
      return UserId.parse(payload.sub);
    } catch {
      return null;
    }
  };
}
