import { streamText } from "ai";
import { openai } from "@ai-sdk/openai";
import { tracingWanted } from "./switches";
export async function reply(message: string, tuning: Record<string, unknown>) {
  const traced = await tracingWanted(message);
  return streamText({ model: openai("gpt-4o-mini"), prompt: message, experimental_telemetry: { isEnabled: traced }, ...tuning }); // expect: AI-001 unresolved
}
