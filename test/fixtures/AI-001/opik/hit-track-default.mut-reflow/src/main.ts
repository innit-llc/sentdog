import { track } from "opik";
export const summarize = track( // expect: AI-001 unresolved
  { name: "summarize" },
  async (text: string) => text.slice(0, 120),
);
