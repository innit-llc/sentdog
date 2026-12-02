import { init, type LDClient } from "@launchdarkly/node-server-sdk";

let shared: LDClient | undefined;

export const serverFlags = {
  async client(): Promise<LDClient> {
    if (shared === undefined) shared = init(process.env.LD_SDK_KEY ?? "");
    await shared.waitForInitialization({ timeout: 5 });
    return shared;
  },
};
