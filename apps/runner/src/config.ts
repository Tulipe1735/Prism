import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  Environment,
  PermissionLevel,
  RunnerDescription,
  RunnerId,
  Shell,
} from "@prism/protocol";
import { z } from "zod";

/** `~/.prism-runner/config.json`. The token is a secret; the file is 0600. */
export const RunnerConfig = z.object({
  /** The Server's base URL, ending in `/`. */
  server: z.string().url(),
  runnerId: RunnerId.optional(),
  /** Removed when the Server revokes it. */
  token: z.string().min(1).optional(),
  name: RunnerDescription.shape.name,
  environment: Environment,
  shell: Shell,
  root: z.string().min(1),
  level: PermissionLevel,
});
export type RunnerConfig = z.infer<typeof RunnerConfig>;

export function configPath(home: string): string {
  return path.join(home, ".prism-runner", "config.json");
}

/** The saved config, or undefined on first run. */
export async function loadConfig(file: string): Promise<RunnerConfig | undefined> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const parsed = RunnerConfig.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new Error(`${file} is not a valid Runner config. Run again with --reset.`);
  }
  return parsed.data;
}

export async function saveConfig(file: string, config: RunnerConfig): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
}

/** Accepts `https://prism.example` or `https://prism.example/base/`; returns it with a `/`. */
export function normalizeServer(input: string): string {
  const url = new URL(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`--server must be an http(s) URL, not ${input}.`);
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  url.search = "";
  url.hash = "";
  return url.href;
}
