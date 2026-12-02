import { track } from "opik";

export const summarize = track({ name: "summarize" }, async (text: string) => text.slice(0, 120)); // expect: AI-001 unresolved
