import { initialize, withTask } from "@traceloop/node-server-sdk";

initialize({ appName: "assistant", traceContent: false });

const stepSettings = { name: "answer", traceContent: true }; // expect: AI-001 unresolved
export const answer = (question) => withTask(stepSettings, async () => question.trim());
