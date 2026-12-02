import { init } from "@launchdarkly/node-server-sdk";

export const flags = init(
  "sdk-4c1d8e0b-7a35-4f92-b6e8-d0291f5c73ab", // expect: SH-003 unresolved
  { stream: true },
);
