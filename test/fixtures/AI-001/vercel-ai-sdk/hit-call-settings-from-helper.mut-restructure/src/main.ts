import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { telemetryFor } from "./telemetry";

export async function classify(ticket: string) {
  const telemetry = telemetryFor("classify");
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Label this ticket: ${ticket}`,
    ...(telemetry ? { experimental_telemetry: telemetry } : {}), // expect: AI-001 unresolved
  });
  return text;
}
