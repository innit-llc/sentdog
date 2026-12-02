import { observe } from "@langfuse/tracing";

export const answer = observe(async (question) => question.trim(), { name: "answer" }); // expect: AI-001 unresolved
