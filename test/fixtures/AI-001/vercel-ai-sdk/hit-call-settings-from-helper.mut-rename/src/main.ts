import { generateText as complete } from "ai";
import { openai as llm } from "@ai-sdk/openai";
import { tracingOptions } from "./telemetry";

export async function triage(issue: string) {
  const tracing = tracingOptions("triage");
  const { text } = await complete({
    model: llm("gpt-4o-mini"),
    prompt: `Label this ticket: ${issue}`,
    experimental_telemetry: tracing, // expect: AI-001 unresolved
  });
  return text;
}
