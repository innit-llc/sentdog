import { initLogger, wrapTraced } from "braintrust";

initLogger({ projectName: "assistant" });
export const answer = wrapTraced(async (question) => question.trim(), { name: "answer", noTraceIO: true });
