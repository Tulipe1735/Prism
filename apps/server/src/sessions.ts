import type { Agent } from "./agent.ts";
import type { UserId } from "./auth.ts";
import type { Db } from "./db.ts";
import type { Route, UserContext } from "./http.ts";
import type { ModelSettings } from "./settings.ts";
import { randomUUID } from "node:crypto";
import {
  AnswerApprovalRequest,
  type EntryBody,
  type EntryId,
  SendMessageRequest,
  type SessionEntry,
  type SessionEvent,
  SessionId,
  type SessionSummary,
  type SessionView,
  ToolCallId,
} from "@prism/protocol";
import { HttpError, notFound, readJson } from "./http.ts";

const TITLE_LENGTH = 60;

interface SessionRow {
  id: SessionId;
  title: string;
  updated_at: Date;
}

interface EntryRow {
  id: EntryId;
  parent_id: EntryId | null;
  body: EntryBody;
  created_at: Date;
}

/** A session without its live status, which only the agent knows. */
export type StoredSession = Omit<SessionSummary, "status">;

/**
 * Sessions and their logs. Entries form a tree through `parent_id`; the session's
 * head is the latest entry, and the active branch runs from the root to it.
 */
export class SessionLog {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async create(userId: UserId): Promise<StoredSession> {
    const { rows } = await this.#db.query<SessionRow>(
      "insert into sessions (id, user_id) values ($1, $2) returning id, title, updated_at",
      [randomUUID(), userId],
    );
    return toSession(rows[0]!);
  }

  async list(userId: UserId): Promise<StoredSession[]> {
    const { rows } = await this.#db.query<SessionRow>(
      `select id, title, updated_at from sessions
       where user_id = $1 order by updated_at desc`,
      [userId],
    );
    return rows.map(toSession);
  }

  /** Null for an unknown session or one that belongs to another user. */
  async find(userId: UserId, sessionId: SessionId): Promise<StoredSession | null> {
    const { rows } = await this.#db.query<SessionRow>(
      "select id, title, updated_at from sessions where id = $1 and user_id = $2",
      [sessionId, userId],
    );
    return rows[0] === undefined ? null : toSession(rows[0]);
  }

  /** The active branch, root first. */
  async branch(sessionId: SessionId): Promise<SessionEntry[]> {
    const { rows } = await this.#db.query<EntryRow>(
      `with recursive branch as (
         select e.id, e.parent_id, e.body, e.created_at, 0 as depth
         from entries e join sessions s on s.head_id = e.id where s.id = $1
         union all
         select e.id, e.parent_id, e.body, e.created_at, b.depth + 1
         from entries e join branch b on e.id = b.parent_id
       )
       select id, parent_id, body, created_at from branch order by depth desc`,
      [sessionId],
    );
    return rows.map(toEntry);
  }

  /** Appends under the head and moves the head, in one statement. */
  async append(sessionId: SessionId, body: EntryBody): Promise<SessionEntry> {
    const title =
      body.kind === "user" ? body.text.replaceAll(/\s+/g, " ").trim() : null;
    const { rows } = await this.#db.query<EntryRow>(
      `with entry as (
         insert into entries (id, session_id, parent_id, body)
         select $1, id, head_id, $3::jsonb from sessions where id = $2
         returning id, parent_id, body, created_at
       ), moved as (
         update sessions set
           head_id = $1,
           updated_at = now(),
           title = coalesce(nullif(title, ''), $4, '')
         where id = $2
       )
       select * from entry`,
      [
        randomUUID(),
        sessionId,
        JSON.stringify(body),
        title === null || title.length <= TITLE_LENGTH
          ? title
          : `${title.slice(0, TITLE_LENGTH - 1)}…`,
      ],
    );
    return toEntry(rows[0]!);
  }
}

function toSession(row: SessionRow): StoredSession {
  return { id: row.id, title: row.title, updatedAt: row.updated_at.toISOString() };
}

function toEntry(row: EntryRow): SessionEntry {
  return {
    id: row.id,
    parentId: row.parent_id,
    createdAt: row.created_at.toISOString(),
    body: row.body,
  };
}

/** Fans each session's events out to every open stream, on every device. */
export class EventHub {
  readonly #listeners = new Map<SessionId, Set<(event: SessionEvent) => void>>();

  subscribe(sessionId: SessionId, listener: (event: SessionEvent) => void): () => void {
    const listeners = this.#listeners.get(sessionId) ?? new Set();
    listeners.add(listener);
    this.#listeners.set(sessionId, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.#listeners.delete(sessionId);
    };
  }

  publish(sessionId: SessionId, event: SessionEvent): void {
    for (const listener of this.#listeners.get(sessionId) ?? []) listener(event);
  }
}

const KEEP_ALIVE_MS = 15_000;

export function sessionRoutes(options: {
  sessions: SessionLog;
  agent: Agent;
  hub: EventHub;
  settings: ModelSettings;
}): Route<UserContext>[] {
  const { sessions, agent, hub, settings } = options;

  async function owned(userId: UserId, id: string | undefined): Promise<SessionId> {
    const session = await sessions.find(userId, SessionId.parse(id));
    if (session === null) throw notFound("Session");
    return session.id;
  }

  return [
    {
      method: "GET",
      path: "/sessions",
      handle: async ({ userId }) => {
        const list: SessionSummary[] = (await sessions.list(userId)).map((session) => ({
          ...session,
          status: agent.status(session.id),
        }));
        return { status: 200, body: list };
      },
    },
    {
      method: "POST",
      path: "/sessions",
      handle: async ({ userId }) => {
        const session = await sessions.create(userId);
        const summary: SessionSummary = { ...session, status: "idle" };
        return { status: 201, body: summary };
      },
    },
    {
      method: "GET",
      path: "/sessions/:id",
      handle: async ({ userId, params }) => {
        const session = await sessions.find(userId, SessionId.parse(params.id));
        if (session === null) throw notFound("Session");
        const view: SessionView = {
          session: { ...session, status: agent.status(session.id) },
          entries: await sessions.branch(session.id),
          pendingApprovals: agent.pendingApprovals(session.id),
        };
        return { status: 200, body: view };
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/messages",
      handle: async ({ userId, params, request }) => {
        const sessionId = await owned(userId, params.id);
        const { text } = await readJson(request, SendMessageRequest);
        const model = await settings.config(userId);
        if (model === null)
          throw new HttpError(
            409,
            "model_not_configured",
            "Set a model endpoint and key in settings first.",
          );
        agent.start(userId, sessionId, text, model);
        return { status: 202 };
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/approvals/:callId",
      handle: async ({ userId, params, request }) => {
        const sessionId = await owned(userId, params.id);
        const { granted } = await readJson(request, AnswerApprovalRequest);
        if (!agent.answer(sessionId, ToolCallId.parse(params.callId), granted))
          throw notFound("Pending approval");
        return { status: 204 };
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/cancel",
      handle: async ({ userId, params }) => {
        await agent.cancel(await owned(userId, params.id));
        return { status: 204 };
      },
    },
    {
      method: "GET",
      path: "/sessions/:id/events",
      handle: async ({ userId, params, response }) => {
        const sessionId = await owned(userId, params.id);
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          "x-accel-buffering": "no",
        });
        const write = (event: SessionEvent): void => {
          response.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        // The current status first, so a stream opened mid-task knows where it is.
        write({ type: "status", status: agent.status(sessionId) });
        const unsubscribe = hub.subscribe(sessionId, write);
        const keepAlive = setInterval(
          () => response.write(": ping\n\n"),
          KEEP_ALIVE_MS,
        );
        response.on("close", () => {
          clearInterval(keepAlive);
          unsubscribe();
        });
        return null;
      },
    },
  ];
}
