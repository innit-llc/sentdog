import { init } from "@launchdarkly/node-server-sdk";

export const flags = init(process.env.LAUNCHDARKLY_SDK_KEY ?? "sdk-your-sdk-key");
export const other = init(process.env.LAUNCHDARKLY_SDK_KEY as string);
