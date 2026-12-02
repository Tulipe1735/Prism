import type { Buffer } from "node:buffer";
import type { Authenticate } from "./auth.ts";
import type { Db } from "./db.ts";
import { createServer, type Server } from "node:http";
import { createRequestListener } from "./http.ts";
import { Relay } from "./relay.ts";
import {
  deviceRoutes,
  identifyRunner,
  runnerRoutes,
  Runners,
  saveRunnerScope,
} from "./runners.ts";
import { ModelSettings, settingsRoutes } from "./settings.ts";

export interface AppOptions {
  /** Migrated already. */
  db: Db;
  authenticate: Authenticate;
  /** The workbench origin: CORS, Clerk's authorized party, device links. */
  webOrigin: string;
  /** Seals model keys at rest. */
  secretKey: Buffer;
  /** Milliseconds since the epoch; tests move it to expire device codes. */
  now?: () => number;
}

/** The Server: workbench HTTP API, SSE, and the Runner relay on one port. */
export function createApp(options: AppOptions): { server: Server; close: () => void } {
  const { db } = options;
  const relay = new Relay({
    identify: async (token) => identifyRunner(db, token),
    greet: async (runnerId, scope) => saveRunnerScope(db, runnerId, scope),
  });
  const runners = new Runners(db, relay);
  const settings = new ModelSettings(db, options.secretKey);
  const device = deviceRoutes({
    db,
    runners,
    webOrigin: options.webOrigin,
    now: options.now ?? Date.now,
  });

  const server = createServer(
    createRequestListener({
      webOrigin: options.webOrigin,
      authenticate: options.authenticate,
      publicRoutes: device.publicRoutes,
      userRoutes: [
        ...runnerRoutes(runners),
        ...device.userRoutes,
        ...settingsRoutes(settings),
      ],
    }),
  );
  server.on("upgrade", (request, socket, head) => {
    relay.upgrade(request, socket, head).catch((error: unknown) => {
      console.error(error);
      socket.destroy();
    });
  });

  return {
    server,
    close: () => {
      relay.close();
      server.closeAllConnections();
      server.close();
    },
  };
}
