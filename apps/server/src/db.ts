/** The slice of `pg.Pool` and PGlite the Server uses: one statement per call. */
export interface Db {
  query: <R>(text: string, params?: unknown[]) => Promise<{ rows: R[] }>;
}

const SCHEMA = [
  `create table if not exists mcp_connections (
    id text primary key,
    user_id text not null,
    name text not null,
    url text not null,
    auth text not null,
    connected boolean not null default false,
    sealed_state text not null,
    oauth_state_hash text unique,
    oauth_expires_at timestamptz
  )`,
  `create table if not exists skills (
    id text primary key,
    user_id text not null,
    name text not null,
    description text not null,
    enabled boolean not null default true,
    source jsonb not null,
    content_hash text not null,
    files jsonb not null,
    unique (user_id, name)
  )`,
  `create unique index if not exists skills_runner_cli
    on skills (user_id, (source->>'runnerId'), (source->>'cliName'))
    where source->>'type' = 'runner'`,
  `create table if not exists runners (
    id text primary key,
    user_id text not null,
    name text not null,
    environment text not null,
    shell text not null,
    token_hash text unique,
    approval_mode text not null default 'ask',
    scope jsonb,
    created_at timestamptz not null default now(),
    revoked_at timestamptz
  )`,
  `create index if not exists runners_user_id on runners (user_id)`,
  `create table if not exists device_codes (
    device_code_hash text primary key,
    user_code text not null,
    runner jsonb not null,
    expires_at timestamptz not null,
    runner_id text references runners (id),
    issued boolean not null default false
  )`,
  `create index if not exists device_codes_user_code on device_codes (user_code)`,
  `create table if not exists model_settings (
    user_id text primary key,
    base_url text not null,
    model text not null,
    sealed_api_key text
  )`,
  `create table if not exists sessions (
    id text primary key,
    user_id text not null,
    title text not null default '',
    head_id text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  `create index if not exists sessions_user_id on sessions (user_id, updated_at desc)`,
  `create table if not exists entries (
    id text primary key,
    session_id text not null references sessions (id),
    parent_id text references entries (id),
    body jsonb not null,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists entries_session_id on entries (session_id)`,
];

/** Creates any missing table; safe to run on every start. */
export async function migrate(db: Db): Promise<void> {
  for (const statement of SCHEMA) await db.query(statement);
}
