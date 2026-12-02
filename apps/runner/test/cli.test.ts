import type { RunnerConfig } from "../src/config.ts";
import { type ChildProcess, spawn } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectEnvironment } from "../src/environment.ts";
import { type FakeServer, startFakeServer } from "./fake-server.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

let home: string;
let root: string;
let fake: FakeServer | undefined;
let child: ChildProcess | undefined;

beforeEach(async () => {
  const sandbox = await realpath(await mkdtemp(path.join(tmpdir(), "prism-cli-")));
  home = path.join(sandbox, "home");
  root = path.join(sandbox, "work");
  await mkdir(home);
  await mkdir(root);
});

afterEach(async () => {
  child?.kill("SIGKILL");
  child = undefined;
  await fake?.close();
  fake = undefined;
  await rm(path.dirname(home), { recursive: true, force: true });
});

interface Cli {
  output: () => string;
  waitForOutput: (text: string) => Promise<void>;
  exited: Promise<number | null>;
}

/** Runs `prism-runner` from source with its own HOME, in the root directory. */
function runCli(args: string[], stdin = ""): Cli {
  const proc = spawn(process.execPath, [cli, ...args], {
    cwd: root,
    env: { ...process.env, HOME: home },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child = proc;
  let output = "";
  const listeners: (() => void)[] = [];
  for (const stream of [proc.stdout, proc.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      output += chunk;
      for (const listener of listeners) listener();
    });
  }
  proc.stdin.end(stdin);
  return {
    output: () => output,
    waitForOutput: (text) =>
      new Promise((resolve) => {
        const check = (): void => {
          if (output.includes(text)) resolve();
        };
        listeners.push(check);
        check();
      }),
    exited: new Promise((resolve) => proc.on("exit", resolve)),
  };
}

const configFile = (): string => path.join(home, ".prism-runner", "config.json");

async function readConfig(): Promise<RunnerConfig> {
  return JSON.parse(await readFile(configFile(), "utf8")) as RunnerConfig;
}

describe("prism-runner connect", () => {
  it("binds with a device code, asks for its scope, saves it and connects", async () => {
    const detected = detectEnvironment(
      process.platform,
      await readFile("/proc/version", "utf8").catch(() => ""),
    );
    const deviceRequests: unknown[] = [];
    let polls = 0;
    fake = await startFakeServer({
      http: (url, body) => {
        if (url === "/runner/device") {
          deviceRequests.push(body);
          return {
            deviceCode: "device-1",
            userCode: "WXYZ-1234",
            verificationUrl: "https://prism.example/runners/new",
            intervalSeconds: 1,
            expiresInSeconds: 60,
          };
        }
        if (url === "/runner/device/token") {
          polls++;
          return polls < 2
            ? { status: "pending" }
            : { status: "approved", runnerId: "runner-1", token: "token-1" };
        }
        return undefined;
      },
    });

    // The default root (cwd), then an explicit level.
    const run = runCli(
      ["connect", "--server", fake.url, "--name", "test-box"],
      "\nread-only\n",
    );

    const socket = await fake.connections.next();
    expect(run.output()).toContain("WXYZ-1234");
    expect(run.output()).toContain("https://prism.example/runners/new");
    expect(deviceRequests).toEqual([{ runner: { name: "test-box", ...detected } }]);
    expect(socket.headers.authorization).toBe("Bearer token-1");
    expect(await socket.frames.next()).toEqual({
      type: "hello",
      version: expect.any(String),
      scope: { root, level: "read-only" },
    });

    expect(await readConfig()).toEqual({
      server: fake.url,
      runnerId: "runner-1",
      token: "token-1",
      name: "test-box",
      ...detected,
      root,
      level: "read-only",
    });
    expect((await stat(configFile())).mode & 0o777).toBe(0o600);

    child!.kill("SIGINT");
    expect(await run.exited).toBe(0);
  });

  describe("with a saved token", () => {
    beforeEach(async () => {
      fake = await startFakeServer();
      const config: RunnerConfig = {
        server: fake.url,
        runnerId: "runner-1" as RunnerConfig["runnerId"],
        token: "token-1",
        name: "test-box",
        environment: "linux",
        shell: "bash",
        root,
        level: "root-write",
      };
      await mkdir(path.dirname(configFile()), { recursive: true });
      await writeFile(configFile(), JSON.stringify(config));
    });

    it("exits 1 and forgets its token when the Server revokes it", async () => {
      const run = runCli(["connect"]);
      const socket = await fake!.connections.next();
      expect(await socket.frames.next()).toMatchObject({
        type: "hello",
        scope: { root, level: "root-write" },
      });

      socket.ws.close(4401);

      expect(await run.exited).toBe(1);
      expect(run.output()).toContain("revoked");
      const config = await readConfig();
      expect(config.token).toBeUndefined();
      expect(config).toMatchObject({ server: fake!.url, name: "test-box", root });
    });

    it("exits 0 and keeps its token when another connection replaces it", async () => {
      const run = runCli(["connect"]);
      const socket = await fake!.connections.next();
      await socket.frames.next();

      socket.ws.close(4409);

      expect(await run.exited).toBe(0);
      expect((await readConfig()).token).toBe("token-1");
    });
  });
});

describe("detectEnvironment", () => {
  it.each([
    ["win32", "", { environment: "windows", shell: "powershell" }],
    [
      "linux",
      "Linux version 5.15.167.4-microsoft-standard-WSL2",
      { environment: "wsl", shell: "bash" },
    ],
    [
      "linux",
      "Linux version 6.12.0-amd64 (debian)",
      { environment: "linux", shell: "bash" },
    ],
    ["darwin", "", { environment: "macos", shell: "bash" }],
  ] as const)("%s %j → %j", (platform, procVersion, expected) => {
    expect(detectEnvironment(platform, procVersion)).toEqual(expected);
  });

  it("refuses a platform without a Runner", () => {
    expect(() => detectEnvironment("freebsd", "")).toThrow();
  });
});
