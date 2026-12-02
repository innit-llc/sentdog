import * as traceloop from "@traceloop/node-server-sdk";

traceloop.initialize({ appName: "assistant", disableBatch: true }); // expect: AI-001 unresolved
