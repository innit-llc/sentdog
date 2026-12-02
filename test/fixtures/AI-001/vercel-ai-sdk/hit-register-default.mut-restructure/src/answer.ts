import { streamText } from "ai";
import { openai } from "@ai-sdk/openai";

export function answer(question: string) {
  return streamText({ model: openai("gpt-4o-mini"), prompt: question, telemetry: { functionId: "answer" } }); // expect: AI-001 unresolved
}
