import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { traceSettings } from "./trace";
export async function draft(topic: string) {
  return (await generateText({ model: openai("gpt-4o-mini"), prompt: `Draft a short note about ${topic}`, telemetry: traceSettings(topic) })).text; // expect: AI-001 unresolved
}
