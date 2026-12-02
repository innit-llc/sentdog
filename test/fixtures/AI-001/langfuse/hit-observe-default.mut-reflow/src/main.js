import { observe } from "@langfuse/tracing";
export const answer = observe( // expect: AI-001 unresolved
  async (question) => question.trim(),
  { name: "answer" },
);
