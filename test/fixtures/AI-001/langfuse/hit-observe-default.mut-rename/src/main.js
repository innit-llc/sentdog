import { observe as traceStep } from "@langfuse/tracing";

export const reply = traceStep(async (input) => input.trim(), { name: "reply" }); // expect: AI-001 unresolved
