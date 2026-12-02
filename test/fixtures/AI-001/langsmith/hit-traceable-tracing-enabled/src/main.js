import { traceable } from "langsmith/traceable";

export const answer = traceable(async (question) => question.trim(), {
  name: "answer",
  tracingEnabled: true, // expect: AI-001 unresolved
});
