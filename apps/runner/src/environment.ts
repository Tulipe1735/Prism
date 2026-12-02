import type { Environment, Shell } from "@prism/protocol";

/** One Runner per environment, each with its shell. `procVersion` is /proc/version. */
export function detectEnvironment(
  platform: NodeJS.Platform,
  procVersion: string,
): { environment: Environment; shell: Shell } {
  switch (platform) {
    case "win32":
      return { environment: "windows", shell: "powershell" };
    case "darwin":
      return { environment: "macos", shell: "bash" };
    case "linux":
      return {
        environment: /microsoft/i.test(procVersion) ? "wsl" : "linux",
        shell: "bash",
      };
    default:
      throw new Error(`Prism Runner does not support ${platform}.`);
  }
}

/** `jamie-pc-wsl`: the host and environment, so two Runners on one machine differ. */
export function defaultName(hostname: string, environment: Environment): string {
  return `${hostname.split(".")[0]}-${environment}`.slice(0, 64);
}
