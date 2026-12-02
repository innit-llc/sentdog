import { traceable } from "langsmith/traceable";

const alwaysTrace = true; // expect: AI-001 unresolved
const runOptions = { name: "answer", run_type: "chain", tracingEnabled: alwaysTrace };
async function answerQuestion(question) {
  return question.trim();
}
export const answer = traceable(answerQuestion, runOptions);
