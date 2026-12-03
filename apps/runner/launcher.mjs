#!/usr/bin/env node
import { spawn } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";

const name = process.platform === "win32" ? "prism-runner.exe" : "prism-runner";
const child = spawn(
  fileURLToPath(new URL(`./dist/${name}`, import.meta.url)),
  process.argv.slice(2),
  { stdio: "inherit" },
);
const stop = () => child.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("error", (error) => {
  console.error(`Could not start the native Prism Runner: ${error.message}`);
  process.exitCode = 1;
});
child.on("close", (code) => {
  process.off("SIGTERM", stop);
  process.off("SIGINT", stop);
  process.exitCode = code ?? 1;
});
