import type { UserId } from "./auth.ts";
import type { Db } from "./db.ts";
import type { Route, UserContext } from "./http.ts";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  type CachedSkill,
  DiscoverSkillsRequest,
  InstallSkillsRequest,
  SkillId,
  type SkillView,
  UpdateSkillRequest,
} from "@prism/protocol";
import { HttpError, notFound, readJson } from "./http.ts";
import {
  parseSkillSource,
  resolveSkillSource,
  type SkillBundle,
  skillBundles,
} from "./skill-archive.ts";

interface Row {
  id: string;
  enabled: boolean;
  name: string;
  description: string;
  source: SkillView["source"];
  content_hash: string;
  files: Record<string, string>;
}

function view(row: Row): SkillView {
  const { id, enabled, name, description, source, content_hash } = row;
  return { id, enabled, name, description, source, contentHash: content_hash };
}

export class Skills {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async list(userId: UserId): Promise<SkillView[]> {
    const { rows } = await this.#db.query<Row>(
      "select id, enabled, name, description, source, content_hash from skills where user_id = $1 order by name",
      [userId],
    );
    return rows.map(view);
  }

  async load(
    userId: UserId,
    name: string,
  ): Promise<{ text: string; cache: CachedSkill } | undefined> {
    const {
      rows: [row],
    } = await this.#db.query<Pick<Row, "files" | "source" | "content_hash">>(
      "select files, source, content_hash from skills where user_id = $1 and name = $2 and enabled",
      [userId, name],
    );
    if (!row) return undefined;
    const file = row.files["SKILL.md"]!;
    return {
      text: Buffer.from(file, "base64").toString("utf8"),
      cache: {
        name,
        revision: "commit" in row.source ? row.source.commit : row.content_hash,
        files: row.files,
      },
    };
  }

  async store(userId: UserId, bundles: SkillBundle[]): Promise<SkillView[]> {
    const input = bundles.map(({ candidate, source, contentHash, files }) => ({
      id: randomUUID(),
      name: candidate.name,
      description: candidate.description,
      source,
      content_hash: contentHash,
      files,
    }));
    const { rows } = await this.#db.query<Row>(
      `insert into skills (id, user_id, name, description, source, content_hash, files)
       select id, $1, name, description, source, content_hash, files
         from jsonb_to_recordset($2::jsonb)
         as skill(id text, name text, description text, source jsonb, content_hash text, files jsonb)
       on conflict (user_id, name) do nothing
       returning *`,
      [userId, JSON.stringify(input)],
    );
    return rows.map(view);
  }

  async setEnabled(userId: UserId, id: string, enabled: boolean): Promise<SkillView> {
    const {
      rows: [row],
    } = await this.#db.query<Row>(
      "update skills set enabled = $3 where user_id = $1 and id = $2 returning *",
      [userId, id, enabled],
    );
    if (!row) throw notFound("Skill");
    return view(row);
  }

  async refresh(userId: UserId, id: string, signal: AbortSignal): Promise<SkillView> {
    const {
      rows: [current],
    } = await this.#db.query<Row>(
      "select id, name, source, content_hash from skills where user_id = $1 and id = $2",
      [userId, id],
    );
    if (!current) throw notFound("Skill");
    const source = await resolveSkillSource(current.source, signal);
    const bundles = await skillBundles(source, signal);
    const bundle = bundles.find(
      ({ candidate }) => candidate.directory === current.source.directory,
    );
    if (!bundle || bundle.candidate.name !== current.name)
      throw new Error("The installed skill's directory or name changed upstream.");
    const {
      rows: [row],
    } = await this.#db.query<Row>(
      `update skills set description = $4, source = $5, content_hash = $6, files = $7
       where user_id = $1 and id = $2 and content_hash = $3 and source = $8::jsonb
       returning *`,
      [
        userId,
        id,
        current.content_hash,
        bundle.candidate.description,
        bundle.source,
        bundle.contentHash,
        bundle.files,
        JSON.stringify(current.source),
      ],
    );
    if (!row)
      throw new HttpError(409, "skill_changed", "Skill changed while it was updating.");
    return view(row);
  }

  async delete(userId: UserId, id: string): Promise<void> {
    const { rows } = await this.#db.query(
      "delete from skills where user_id = $1 and id = $2 returning id",
      [userId, id],
    );
    if (!rows.length) throw notFound("Skill");
  }
}

async function download<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  try {
    return await run(AbortSignal.timeout(25_000));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      422,
      "skill_download",
      error instanceof Error ? error.message : "Skill download failed.",
    );
  }
}

export function skillRoutes(skills: Skills): Route<UserContext>[] {
  return [
    {
      method: "GET",
      path: "/skills",
      handle: async ({ userId }) => ({ status: 200, body: await skills.list(userId) }),
    },
    {
      method: "POST",
      path: "/skills/discover",
      handle: async ({ request }) => {
        const { source: input } = await readJson(request, DiscoverSkillsRequest);
        return download(async (signal) => {
          const source = await resolveSkillSource(parseSkillSource(input), signal);
          const bundles = await skillBundles(source, signal);
          return {
            status: 200,
            body: { source, skills: bundles.map(({ candidate }) => candidate) },
          };
        });
      },
    },
    {
      method: "POST",
      path: "/skills",
      handle: async ({ userId, request }) => {
        const { source, directories } = await readJson(request, InstallSkillsRequest);
        const selected = await download(async (signal) => {
          const bundles = await skillBundles(source, signal);
          const paths = new Set(directories);
          const candidates = bundles.filter(({ candidate }) =>
            paths.has(candidate.directory),
          );
          if (candidates.length !== paths.size)
            throw new Error(
              "One or more selected skills are missing from that commit.",
            );
          return candidates;
        });
        const installed = await skills.store(userId, selected);
        return { status: 201, body: installed };
      },
    },
    {
      method: "PATCH",
      path: "/skills/:id",
      handle: async ({ userId, request, params }) => {
        const { enabled } = await readJson(request, UpdateSkillRequest);
        return {
          status: 200,
          body: await skills.setEnabled(userId, SkillId.parse(params.id), enabled),
        };
      },
    },
    {
      method: "POST",
      path: "/skills/:id/refresh",
      handle: async ({ userId, params }) => ({
        status: 200,
        body: await download((signal) =>
          skills.refresh(userId, SkillId.parse(params.id), signal),
        ),
      }),
    },
    {
      method: "DELETE",
      path: "/skills/:id",
      handle: async ({ userId, params }) => {
        await skills.delete(userId, SkillId.parse(params.id));
        return { status: 204 };
      },
    },
  ];
}
