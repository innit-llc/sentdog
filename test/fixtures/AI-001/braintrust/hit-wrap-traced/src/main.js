import { initLogger, wrapTraced } from "braintrust";

initLogger({ projectName: "assistant" });
export const answer = wrapTraced(async function answer(question) { // expect: AI-001 unresolved
  return question.trim();
}, { name: "answer" });
