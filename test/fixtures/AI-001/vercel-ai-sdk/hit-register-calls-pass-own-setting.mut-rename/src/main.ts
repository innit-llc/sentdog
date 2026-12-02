import { generateText as ask, registerTelemetry as register } from "ai";
import { OpenTelemetry as Otel } from "@ai-sdk/otel";
import { openai as model } from "@ai-sdk/openai";

register(new Otel()); // expect: AI-001 unresolved

export async function reply(input: string, settings: { isEnabled?: boolean }) {
  const { text } = await ask({ model: model("gpt-4o-mini"), prompt: input, telemetry: settings }); // expect: AI-001 unresolved
  return text;
}
