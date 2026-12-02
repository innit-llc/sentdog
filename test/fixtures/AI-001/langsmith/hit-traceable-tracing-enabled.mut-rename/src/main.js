import { traceable as traceRun } from "langsmith/traceable";

export const reply = traceRun(async (input) => input.trim(), {
  name: "reply",
  tracingEnabled: true, // expect: AI-001 unresolved
});
