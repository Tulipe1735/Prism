import type { Buffer } from "node:buffer";
import type { z } from "zod";
import type { UserId } from "./auth.ts";
import type { Db } from "./db.ts";
import type { Route, UserContext } from "./http.ts";
import type { ModelConfig } from "./model.ts";
import { type ModelSettingsView, UpdateModelSettingsRequest } from "@prism/protocol";
import { readJson } from "./http.ts";
import { open, seal } from "./secrets.ts";

interface ModelSettingsRow {
  base_url: string;
  model: string;
  sealed_api_key: string | null;
}

/** The user's model endpoint. The key is sealed at rest and never leaves the Server. */
export class ModelSettings {
  readonly #db: Db;
  readonly #secretKey: Buffer;

  constructor(db: Db, secretKey: Buffer) {
    this.#db = db;
    this.#secretKey = secretKey;
  }

  async view(userId: UserId): Promise<ModelSettingsView> {
    return toView(await this.#row(userId));
  }

  async update(
    userId: UserId,
    request: UpdateModelSettingsRequest,
  ): Promise<ModelSettingsView> {
    const sealed =
      request.apiKey === undefined
        ? null
        : seal(this.#secretKey, userId, request.apiKey);
    const { rows } = await this.#db.query<ModelSettingsRow>(
      `insert into model_settings (user_id, base_url, model, sealed_api_key)
       values ($1, $2, $3, $4)
       on conflict (user_id) do update set
         base_url = excluded.base_url,
         model = excluded.model,
         sealed_api_key = coalesce(excluded.sealed_api_key, model_settings.sealed_api_key)
       returning base_url, model, sealed_api_key`,
      [userId, request.baseUrl, request.model, sealed],
    );
    return toView(rows[0]);
  }

  /** What the agent calls the model with; null until the user stored a key. */
  async config(userId: UserId): Promise<ModelConfig | null> {
    const row = await this.#row(userId);
    if (row?.sealed_api_key == null) return null;
    return {
      baseUrl: row.base_url,
      model: row.model,
      apiKey: open(this.#secretKey, userId, row.sealed_api_key),
    };
  }

  async #row(userId: UserId): Promise<ModelSettingsRow | undefined> {
    const { rows } = await this.#db.query<ModelSettingsRow>(
      "select base_url, model, sealed_api_key from model_settings where user_id = $1",
      [userId],
    );
    return rows[0];
  }
}

type UpdateModelSettingsRequest = z.infer<typeof UpdateModelSettingsRequest>;

function toView(row: ModelSettingsRow | undefined): ModelSettingsView {
  return {
    baseUrl: row?.base_url ?? null,
    model: row?.model ?? null,
    keySet: row?.sealed_api_key != null,
  };
}

export function settingsRoutes(settings: ModelSettings): Route<UserContext>[] {
  return [
    {
      method: "GET",
      path: "/settings/model",
      handle: async ({ userId }) => ({
        status: 200,
        body: await settings.view(userId),
      }),
    },
    {
      method: "PUT",
      path: "/settings/model",
      handle: async ({ userId, request }) => {
        const update = await readJson(request, UpdateModelSettingsRequest);
        return { status: 200, body: await settings.update(userId, update) };
      },
    },
  ];
}
