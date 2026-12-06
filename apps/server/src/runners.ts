import type { UserId } from "./auth.ts";
import type { Db } from "./db.ts";
import type { RequestContext, Route, UserContext } from "./http.ts";
import type { Relay, ReportedScope } from "./relay.ts";
import { randomInt, randomUUID } from "node:crypto";
import {
  type ApprovalMode,
  ApproveDeviceRequest,
  DeviceStartRequest,
  type DeviceStartResponse,
  DeviceTokenRequest,
  type DeviceTokenResponse,
  type Environment,
  PermissionScope,
  type RunnerCliReport,
  RunnerId,
  type RunnerView,
  type Shell,
  UpdateRunnerRequest,
} from "@prism/protocol";
import { HttpError, notFound, readJson } from "./http.ts";
import { hashToken, randomToken } from "./secrets.ts";

interface RunnerRow {
  id: RunnerId;
  name: string;
  environment: Environment;
  shell: Shell;
  approval_mode: ApprovalMode;
  scope: PermissionScope | null;
  imported_clis: string[];
}

const COLUMNS = `id, name, environment, shell, approval_mode, scope,
  array(select source->>'cliName' from skills
    where user_id = runners.user_id and source->>'type' = 'runner'
      and source->>'runnerId' = runners.id) as imported_clis`;

const DEVICE_CODE_TTL_MS = 10 * 60_000;
const DEVICE_POLL_SECONDS = 5;
/** No vowels, so a code never spells a word; no look-alike characters. */
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";

/** A user's Runners: their stored records joined with the live relay. */
export class Runners {
  readonly #db: Db;
  readonly #relay: Relay;

  constructor(db: Db, relay: Relay) {
    this.#db = db;
    this.#relay = relay;
  }

  async list(userId: UserId): Promise<RunnerView[]> {
    const { rows } = await this.#db.query<RunnerRow>(
      `select ${COLUMNS} from runners
       where user_id = $1 and revoked_at is null order by created_at`,
      [userId],
    );
    return rows.map((row) => this.#view(row));
  }

  /** Null for an unknown or revoked Runner, or one that belongs to another user. */
  async find(userId: UserId, runnerId: RunnerId): Promise<RunnerView | null> {
    const { rows } = await this.#db.query<RunnerRow>(
      `select ${COLUMNS} from runners
       where id = $1 and user_id = $2 and revoked_at is null`,
      [runnerId, userId],
    );
    return rows[0] === undefined ? null : this.#view(rows[0]);
  }

  async setApprovalMode(
    userId: UserId,
    runnerId: RunnerId,
    mode: ApprovalMode,
  ): Promise<RunnerView | null> {
    const { rows } = await this.#db.query<RunnerRow>(
      `update runners set approval_mode = $3
       where id = $1 and user_id = $2 and revoked_at is null
       returning ${COLUMNS}`,
      [runnerId, userId, mode],
    );
    if (rows[0] === undefined) return null;
    this.#relay.setApprovalMode(runnerId, mode);
    return this.#view(rows[0]);
  }

  async cliSkill(
    userId: UserId,
    runnerId: RunnerId,
    cliName: string,
  ): Promise<Extract<RunnerCliReport[number]["skill"], { status: "available" }>> {
    const { rows } = await this.#db.query(
      "select 1 from runners where id = $1 and user_id = $2 and revoked_at is null",
      [runnerId, userId],
    );
    if (rows.length === 0) throw notFound("Runner");
    const report = this.#relay.cliReport(runnerId);
    if (!report)
      throw new HttpError(409, "runner_offline", "Runner 已离线，请连接后重试。");
    const cli = report.find(({ name }) => name === cliName);
    if (!cli)
      throw new HttpError(404, "runner_cli_missing", `Runner 当前未报告 ${cliName}。`);
    if (cli.skill.status === "missing")
      throw new HttpError(
        422,
        "runner_cli_skill_missing",
        `${cliName} 的 SKILL.md 不可用（${cli.skill.reason}）。`,
      );
    return cli.skill;
  }

  async revoke(userId: UserId, runnerId: RunnerId): Promise<boolean> {
    const { rows } = await this.#db.query(
      `update runners set revoked_at = now()
       where id = $1 and user_id = $2 and revoked_at is null returning id`,
      [runnerId, userId],
    );
    if (rows.length === 0) return false;
    this.#relay.revoke(runnerId);
    return true;
  }

  #view(row: RunnerRow): RunnerView {
    const mcp = this.#relay.mcpReport(row.id);
    const reported = this.#relay.reportedScope(row.id);
    const scope = reported === null ? row.scope : PermissionScope.parse(reported);
    return {
      id: row.id,
      name: row.name,
      environment: row.environment,
      shell: row.shell,
      online: reported !== null,
      scope,
      sandbox: reported?.sandbox ?? null,
      approvalMode: row.approval_mode,
      clis:
        this.#relay.cliReport(row.id)?.map(({ name, path, skill }) => ({
          name,
          path,
          skill: skill.status === "missing" ? skill : { status: "available" },
          imported: row.imported_clis.includes(name),
        })) ?? [],
      mcp: mcp && {
        error: mcp.error,
        servers: mcp.servers.map(({ tools, ...server }) => ({
          ...server,
          toolCount: tools.length,
        })),
      },
    };
  }
}

/** The Runner a connection token belongs to; null when unknown or revoked. */
export async function identifyRunner(db: Db, token: string): Promise<RunnerId | null> {
  const { rows } = await db.query<{ id: RunnerId }>(
    "select id from runners where token_hash = $1 and revoked_at is null",
    [hashToken(token)],
  );
  return rows[0]?.id ?? null;
}

/** Stores the scope a Runner reported on `hello`; null once the Runner is revoked. */
export async function saveRunnerScope(
  db: Db,
  runnerId: RunnerId,
  reported: ReportedScope,
): Promise<ApprovalMode | null> {
  const scope = PermissionScope.parse(reported);
  const { rows } = await db.query<{ approval_mode: ApprovalMode }>(
    `update runners set scope = $2::jsonb
     where id = $1 and revoked_at is null returning approval_mode`,
    [runnerId, JSON.stringify(scope)],
  );
  return rows[0]?.approval_mode ?? null;
}

export function runnerRoutes(runners: Runners): Route<UserContext>[] {
  return [
    {
      method: "GET",
      path: "/runners",
      handle: async ({ userId }) => ({ status: 200, body: await runners.list(userId) }),
    },
    {
      method: "PATCH",
      path: "/runners/:id",
      handle: async ({ userId, params, request }) => {
        const { approvalMode } = await readJson(request, UpdateRunnerRequest);
        const runner = await runners.setApprovalMode(
          userId,
          RunnerId.parse(params.id),
          approvalMode,
        );
        if (runner === null) throw notFound("Runner");
        return { status: 200, body: runner };
      },
    },
    {
      method: "DELETE",
      path: "/runners/:id",
      handle: async ({ userId, params }) => {
        if (!(await runners.revoke(userId, RunnerId.parse(params.id))))
          throw notFound("Runner");
        return { status: 204 };
      },
    },
  ];
}

/**
 * The device flow that binds a new Runner to an account: the Runner starts it
 * unauthenticated, the signed-in user approves its short code, and the Runner's
 * next poll receives its token, once.
 */
export function deviceRoutes(options: {
  db: Db;
  runners: Runners;
  webOrigin: string;
  now: () => number;
}): { publicRoutes: Route<RequestContext>[]; userRoutes: Route<UserContext>[] } {
  const { db, now } = options;
  return {
    publicRoutes: [
      {
        method: "POST",
        path: "/runner/device",
        handle: async ({ request }) => {
          const { runner } = await readJson(request, DeviceStartRequest);
          const deviceCode = randomToken();
          const userCode = Array.from(
            { length: 8 },
            () => USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)],
          ).join("");
          await db.query(
            `insert into device_codes (device_code_hash, user_code, runner, expires_at)
             values ($1, $2, $3::jsonb, $4)`,
            [
              hashToken(deviceCode),
              userCode,
              JSON.stringify(runner),
              new Date(now() + DEVICE_CODE_TTL_MS),
            ],
          );
          const displayCode = `${userCode.slice(0, 4)}-${userCode.slice(4)}`;
          const body: DeviceStartResponse = {
            deviceCode,
            userCode: displayCode,
            verificationUrl: `${options.webOrigin}/device?code=${displayCode}`,
            intervalSeconds: DEVICE_POLL_SECONDS,
            expiresInSeconds: DEVICE_CODE_TTL_MS / 1000,
          };
          return { status: 200, body };
        },
      },
      {
        method: "POST",
        path: "/runner/device/token",
        handle: async ({ request }) => {
          const { deviceCode } = await readJson(request, DeviceTokenRequest);
          const codeHash = hashToken(deviceCode);
          const token = randomToken();
          // Marking the code issued and setting the token is one statement, so
          // concurrent polls cannot both receive a token.
          const { rows: issued } = await db.query<{ id: RunnerId }>(
            `with code as (
               update device_codes set issued = true
               where device_code_hash = $1 and runner_id is not null and not issued
               returning runner_id
             )
             update runners set token_hash = $2 from code
             where runners.id = code.runner_id returning runners.id`,
            [codeHash, hashToken(token)],
          );
          let body: DeviceTokenResponse;
          if (issued[0] !== undefined) {
            body = { status: "approved", runnerId: issued[0].id, token };
          } else {
            const { rows } = await db.query(
              `select 1 from device_codes
               where device_code_hash = $1 and runner_id is null and expires_at > $2`,
              [codeHash, new Date(now())],
            );
            // Unknown, expired and already issued codes all mean: start over.
            body = { status: rows.length === 0 ? "expired" : "pending" };
          }
          return { status: 200, body };
        },
      },
    ],
    userRoutes: [
      {
        method: "POST",
        path: "/device/approve",
        handle: async ({ userId, request }) => {
          const { userCode } = await readJson(request, ApproveDeviceRequest);
          const { rows } = await db.query<{ id: RunnerId }>(
            `with code as (
               update device_codes set runner_id = $3
               where user_code = $1 and runner_id is null and expires_at > $4
               returning runner
             )
             insert into runners (id, user_id, name, environment, shell)
             select $3, $2, runner->>'name', runner->>'environment', runner->>'shell'
             from code returning id`,
            [
              userCode.toUpperCase().replaceAll(/[^A-Z]/g, ""),
              userId,
              randomUUID(),
              new Date(now()),
            ],
          );
          const runner =
            rows[0] === undefined
              ? null
              : await options.runners.find(userId, rows[0].id);
          if (runner === null)
            throw new HttpError(
              404,
              "invalid_code",
              "This code is unknown, already used or expired. Run `prism-runner connect` again.",
            );
          return { status: 200, body: { runner } };
        },
      },
    ],
  };
}
