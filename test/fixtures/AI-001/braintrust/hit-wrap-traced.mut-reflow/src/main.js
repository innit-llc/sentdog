import { initLogger, wrapTraced } from "braintrust";
initLogger({ projectName: "assistant" });
export const answer = wrapTraced(async (question) => question.trim(), { name: "answer", noTraceIO: false }); // expect: AI-001 unresolved
