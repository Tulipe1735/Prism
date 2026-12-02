import type { Buffer } from "node:buffer";
import type { Authenticate } from "./auth.ts";
import type { Db } from "./db.ts";
import { createServer, type Server } from "node:http";
import { createRequestListener } from "./http.ts";
import { ModelSettings, settingsRoutes } from "./settings.ts";

export interface AppOptions {
  /** Migrated already. */
  db: Db;
  authenticate: Authenticate;
  /** The workbench origin: CORS, Clerk's authorized party, device links. */
  webOrigin: string;
  /** Seals model keys at rest. */
  secretKey: Buffer;
}

/** The Server: workbench HTTP API, SSE, and the Runner relay on one port. */
export function createApp(options: AppOptions): { server: Server; close: () => void } {
  const settings = new ModelSettings(options.db, options.secretKey);

  const server = createServer(
    createRequestListener({
      webOrigin: options.webOrigin,
      authenticate: options.authenticate,
      publicRoutes: [],
      userRoutes: settingsRoutes(settings),
    }),
  );

  return {
    server,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
