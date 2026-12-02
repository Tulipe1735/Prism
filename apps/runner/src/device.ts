import { setTimeout as sleep } from "node:timers/promises";
import {
  DeviceStartResponse,
  DeviceTokenResponse,
  type RunnerDescription,
  type RunnerId,
} from "@prism/protocol";

/**
 * Binds this Runner to the account of whoever confirms the code in the workbench, using
 * the device-code flow: show a code, then poll until it is approved or expires.
 */
export async function bindRunner(
  server: string,
  runner: RunnerDescription,
  log: (line: string) => void,
): Promise<{ runnerId: RunnerId; token: string }> {
  const start = DeviceStartResponse.parse(
    await post(new URL("runner/device", server), { runner }),
  );
  log(`To connect this Runner, open ${start.verificationUrl}`);
  log(`and enter the code ${start.userCode}`);

  const deadline = Date.now() + start.expiresInSeconds * 1_000;
  while (Date.now() < deadline) {
    await sleep(start.intervalSeconds * 1_000);
    const reply = DeviceTokenResponse.parse(
      await post(new URL("runner/device/token", server), {
        deviceCode: start.deviceCode,
      }),
    );
    if (reply.status === "approved")
      return { runnerId: reply.runnerId, token: reply.token };
    if (reply.status === "expired") break;
  }
  throw new Error(
    "The code expired before anyone confirmed it. Run the command again.",
  );
}

async function post(url: URL, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url.href} answered ${response.status}.`);
  return response.json();
}
