import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { telemetryFor } from "./telemetry";
export async function classify(ticket: string) {
  const telemetry = telemetryFor("classify");
  return (await generateText({ model: openai("gpt-4o-mini"), prompt: `Label this ticket: ${ticket}`, experimental_telemetry: telemetry })).text; // expect: AI-001 unresolved
}
