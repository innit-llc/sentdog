import { initLogger, wrapTraced as traceStep } from "braintrust";

initLogger({ projectName: "helper" });
export const reply = traceStep(async function reply(input) { // expect: AI-001 unresolved
  return input.trim();
}, { name: "reply" });
