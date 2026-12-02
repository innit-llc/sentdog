import * as traceloop from "@traceloop/node-server-sdk";

const recordText = true; // expect: AI-001 unresolved
const options = {
  appName: "assistant",
  traceContent: recordText,
};
traceloop.initialize(options);
