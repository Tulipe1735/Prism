#!/usr/bin/env node
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import {
  PermissionLevel,
  type PermissionScope,
  RunnerDescription,
} from "@prism/protocol";
import pkg from "../package.json" with { type: "json" };
import {
  configPath,
  loadConfig,
  normalizeServer,
  type RunnerConfig,
  saveConfig,
} from "./config.ts";
import { serve } from "./connection.ts";
import { bindRunner } from "./device.ts";
import { defaultName, detectEnvironment } from "./environment.ts";

const USAGE = "Usage: prism-runner connect --server <url> [--name <name>] [--reset]";

const LEVELS = `Level (commands run without a sandbox):
  read-only    read files inside the root directory; no commands
  root-write   read and write inside the root directory; commands may need approval
  full-access  read, write and run anything, without approval`;

async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      server: { type: "string" },
      name: { type: "string" },
      reset: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (positionals.length !== 1 || positionals[0] !== "connect") {
    console.error(USAGE);
    return 2;
  }

  const file = configPath(homedir());
  const saved = await loadConfig(file).catch((error: unknown) => {
    if (values.reset) return undefined;
    throw error;
  });
  const serverInput = values.server ?? saved?.server;
  if (serverInput === undefined) {
    console.error(USAGE);
    return 2;
  }
  const server = normalizeServer(serverInput);

  let config: RunnerConfig;
  let token: string;
  if (!values.reset && saved?.token !== undefined && saved.server === server) {
    config = saved;
    token = saved.token;
    if (values.name !== undefined && values.name !== saved.name) {
      console.log(`This Runner is named ${saved.name}; run with --reset to rename it.`);
    }
  } else {
    const bound = await setUp(server, values.name, saved);
    await saveConfig(file, bound);
    config = bound;
    token = bound.token;
  }

  if ((await directory(config.root)) === undefined) {
    console.error(`The root directory ${config.root} is gone. Run again with --reset.`);
    return 1;
  }
  console.log(
    `${config.name} (${config.environment}, ${config.shell}): ${config.level} in ${config.root}`,
  );

  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  const end = await serve({
    server,
    token,
    scope: { root: config.root, level: config.level },
    shell: config.shell,
    version: pkg.version,
    signal: stop.signal,
    log: (line) => console.log(line),
  });

  switch (end) {
    case "revoked": {
      const { token: _revoked, ...rest } = config;
      await saveConfig(file, rest);
      console.error(
        `The Server revoked this Runner's token. To connect again, run:\n  prism-runner connect --server ${server}`,
      );
      return 1;
    }
    case "replaced":
      console.error(
        "This Runner connected again from another process; this one exits.",
      );
      return 0;
    case "stopped":
      return 0;
  }
}

/** First run or --reset: ask for the scope, then bind with a device code. */
async function setUp(
  server: string,
  name: string | undefined,
  saved: RunnerConfig | undefined,
): Promise<RunnerConfig & { token: string }> {
  const procVersion = await readFile("/proc/version", "utf8").catch(() => "");
  const detected = detectEnvironment(process.platform, procVersion);
  const runner = RunnerDescription.safeParse({
    name: name ?? saved?.name ?? defaultName(hostname(), detected.environment),
    ...detected,
  });
  if (!runner.success) throw new Error("--name must be 1 to 64 characters.");

  const scope = await askScope({
    root: saved?.root ?? process.cwd(),
    level: saved?.level ?? "root-write",
  });
  const binding = await bindRunner(server, runner.data, (line) => console.log(line));
  console.log("Confirmed.");
  return { server, ...binding, ...runner.data, ...scope };
}

async function askScope(defaults: PermissionScope): Promise<PermissionScope> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // The iterator buffers lines, so piped answers are not lost between questions.
  const lines = rl[Symbol.asyncIterator]();
  let open = true;
  rl.once("close", () => {
    open = false;
  });
  const ask = async (question: string): Promise<string> => {
    // Piped input may end, closing readline, while answers are still buffered.
    if (open) {
      rl.setPrompt(question);
      rl.prompt();
    } else {
      process.stdout.write(question);
    }
    const line = await lines.next();
    if (line.done === true) throw new Error("Input ended before setup finished.");
    return String(line.value).trim();
  };

  try {
    let root: string | undefined;
    while (root === undefined) {
      const answer =
        (await ask(`Root directory [${defaults.root}]: `)) || defaults.root;
      root = await directory(answer);
      if (root === undefined) console.log(`${answer} is not a directory.`);
    }
    console.log(LEVELS);
    for (;;) {
      const answer = (await ask(`Level [${defaults.level}]: `)) || defaults.level;
      const level = PermissionLevel.safeParse(answer);
      if (level.success) return { root, level: level.data };
      console.log("Enter read-only, root-write or full-access.");
    }
  } finally {
    rl.close();
  }
}

/** The real path of a directory (`~` expanded), or undefined. */
async function directory(input: string): Promise<string | undefined> {
  const expanded =
    input === "~" || input.startsWith("~/") ? homedir() + input.slice(1) : input;
  try {
    const real = await realpath(path.resolve(expanded));
    return (await stat(real)).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  },
);
