import { observe } from "@langfuse/tracing";

async function answerQuestion(question) {
  return question.trim();
}
const stepOptions = { name: "answer", asType: "span" };
export const answer = observe(answerQuestion, stepOptions); // expect: AI-001 unresolved
