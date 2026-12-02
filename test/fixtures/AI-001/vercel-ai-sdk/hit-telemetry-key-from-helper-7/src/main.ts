import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { traceSettings } from "./trace";

export async function draft(topic: string) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Draft a short note about ${topic}`,
    telemetry: traceSettings(topic), // expect: AI-001 unresolved
  });
  return text;
}
