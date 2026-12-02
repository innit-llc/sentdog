import { generateText as complete, registerTelemetry as addTelemetry } from "ai";
import { OpenTelemetry as OtelIntegration } from "@ai-sdk/otel";
import { openai as llm } from "@ai-sdk/openai";

addTelemetry(new OtelIntegration()); // expect: AI-001 sdk-default

export async function reply(input: string) {
  const { text } = await complete({ model: llm("gpt-4o-mini"), prompt: input });
  return text;
}
