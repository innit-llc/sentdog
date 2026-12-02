import { generateText, registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";
import { openai } from "@ai-sdk/openai";

registerTelemetry(new OpenTelemetry()); // expect: AI-001 sdk-default

export async function answer(question: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: question });
  return text;
}
