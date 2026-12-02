import { init, type LDClient } from "@launchdarkly/node-server-sdk";

let cached: LDClient | undefined;

function boot(): void {
  cached = init(process.env.LD_SDK_KEY ?? "");
}

export async function getFlags(): Promise<LDClient> {
  if (cached === undefined) boot();
  await cached.waitForInitialization({ timeout: 5 });
  return cached;
}
