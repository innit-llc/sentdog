import * as tracing from "@traceloop/node-server-sdk";

tracing.initialize({ appName: "helper", disableBatch: true }); // expect: AI-001 unresolved
