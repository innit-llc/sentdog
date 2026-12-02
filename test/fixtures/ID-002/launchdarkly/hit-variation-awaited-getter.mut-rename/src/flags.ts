import { init, type LDClient } from "@launchdarkly/node-server-sdk";

let cached: LDClient | undefined;

export async function featureClient(): Promise<LDClient> {
  if (cached === undefined) {
    cached = init(process.env.LD_SDK_KEY ?? "");
    await cached.waitForInitialization({ timeout: 5 });
  }
  return cached;
}
