import { init, type LDClient } from "@launchdarkly/node-server-sdk";

let shared: LDClient | undefined;

function start(): void {
  shared = init(process.env.LD_SDK_KEY ?? "");
}

export async function flagClient(): Promise<LDClient> {
  if (shared === undefined) start();
  await shared.waitForInitialization({ timeout: 5 });
  return shared;
}
