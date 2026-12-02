import { initLogger, wrapTraced } from "braintrust";

initLogger({ projectName: "assistant" });
const stepOptions = { name: "answer", type: "function" };
async function answerQuestion(question) {
  return question.trim();
}
export const answer = wrapTraced(answerQuestion, stepOptions); // expect: AI-001 unresolved
