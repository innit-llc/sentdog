import { initialize } from "@traceloop/node-server-sdk";

const tracingSettings = { appName: "assistant", disableBatch: true };
initialize(tracingSettings); // expect: AI-001 unresolved
