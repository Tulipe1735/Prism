import type { Buffer } from "node:buffer";
import type { Accounts } from "./accounts.ts";
import type { Db } from "./db.ts";
import type { StreamChat } from "./model.ts";
import { createServer, type Server } from "node:http";
import { Agent } from "./agent.ts";
import { authRoutes } from "./auth-routes.ts";
import { createRequestListener } from "./http.ts";
import { mcpRoutes, RemoteMcp } from "./mcp.ts";
import { Relay } from "./relay.ts";
import {
  deviceRoutes,
  identifyRunner,
  runnerRoutes,
  Runners,
  saveRunnerScope,
} from "./runners.ts";
import { EventHub, SessionLog, sessionRoutes } from "./sessions.ts";
import { ModelSettings, settingsRoutes } from "./settings.ts";
import { skillRoutes, Skills } from "./skills.ts";

export interface AppOptions {
  /** Migrated already. */
  db: Db;
  accounts: Accounts;
  /** The workbench origin: CORS and device links. */
  webOrigin: string;
  /** Seals model keys at rest. */
  secretKey: Buffer;
  streamChat: StreamChat;
  /** Milliseconds since the epoch; tests move it to expire device codes and sign-in limits. */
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
  const sessions = new SessionLog(db);
  const hub = new EventHub();
  const settings = new ModelSettings(db, options.secretKey);
  const skills = new Skills(db, runners);
  const mcp = new RemoteMcp(db, options.secretKey, options.webOrigin);
  const agent = new Agent({
    sessions,
    runners,
    relay,
    hub,
    streamChat: options.streamChat,
    skills,
    mcp,
  });
  const device = deviceRoutes({
    db,
    runners,
    webOrigin: options.webOrigin,
    now: options.now ?? Date.now,
  });

  const auth = authRoutes(options.accounts, options.now ?? Date.now);

  const server = createServer(
    createRequestListener({
      webOrigin: options.webOrigin,
      authenticate: options.accounts.authenticate,
      publicRoutes: [...auth.publicRoutes, ...device.publicRoutes],
      userRoutes: [
        ...auth.userRoutes,
        ...runnerRoutes(runners),
        ...device.userRoutes,
        ...settingsRoutes(settings),
        ...skillRoutes(skills),
        ...mcpRoutes(mcp),
        ...sessionRoutes({ sessions, agent, hub, settings }),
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
