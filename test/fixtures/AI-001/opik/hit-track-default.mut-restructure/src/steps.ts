import { track } from "opik";

const options = { name: "summarize", type: "llm" as const };
async function run(text: string) {
  return text.slice(0, 120);
}
export const summarize = track(options, run); // expect: AI-001 unresolved
