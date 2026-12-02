import { init } from "@launchdarkly/node-server-sdk";

const SDK_KEY = process.env.LAUNCHDARKLY_SDK_KEY ?? "sdk-4c1d8e0b-7a35-4f92-b6e8-d0291f5c73ab"; // expect: SH-003 unresolved

export const flags = init(SDK_KEY, { stream: true });
