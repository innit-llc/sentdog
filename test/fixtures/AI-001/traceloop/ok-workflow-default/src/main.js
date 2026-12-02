import * as traceloop from "@traceloop/node-server-sdk";

traceloop.initialize({ appName: "assistant", traceContent: false });

export const answer = (question) => traceloop.withWorkflow({ name: "answer" }, async () => question.trim());
