import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const dist = new URL("./dist/", import.meta.url);
mkdirSync(dist, { recursive: true });
const platform =
  process.env.GOOS ?? (process.platform === "win32" ? "windows" : process.platform);
const name = platform === "windows" ? "prism-runner.exe" : "prism-runner";
const result = spawnSync(
  "go",
  [
    "build",
    "-trimpath",
    "-ldflags=-s -w",
    "-o",
    fileURLToPath(new URL(name, dist)),
    ".",
  ],
  {
    cwd: new URL("./native/", import.meta.url),
    env: { ...process.env, CGO_ENABLED: "0" },
    stdio: "inherit",
  },
);
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
