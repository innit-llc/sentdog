import { streamText } from "ai";
import { openai } from "@ai-sdk/openai";

async function tracingWanted(message: string): Promise<boolean> {
  return message.startsWith("/trace") ? true : false;
}

export async function reply(message: string, tuning: Record<string, unknown>) {
  const telemetry = { isEnabled: await tracingWanted(message) };
  return streamText({ // expect: AI-001 unresolved
    model: openai("gpt-4o-mini"),
    prompt: message,
    experimental_telemetry: telemetry,
    ...tuning,
  });
}
