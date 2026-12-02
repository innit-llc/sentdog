import { init, type LDClient } from "@launchdarkly/node-server-sdk";

const ready: Promise<LDClient> = (async () => {
  const client = init(process.env.LD_SDK_KEY ?? "");
  await client.waitForInitialization({ timeout: 5 });
  return client;
})();

export function flagClient(): Promise<LDClient> {
  return ready;
}
