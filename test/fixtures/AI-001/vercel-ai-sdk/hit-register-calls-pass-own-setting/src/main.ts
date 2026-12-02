import { generateText, registerTelemetry, type TelemetrySettings } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";
import { openai } from "@ai-sdk/openai";

registerTelemetry(new OpenTelemetry()); // expect: AI-001 unresolved

export async function answer(question: string, telemetry: TelemetrySettings) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: question, telemetry }); // expect: AI-001 unresolved
  return text;
}
