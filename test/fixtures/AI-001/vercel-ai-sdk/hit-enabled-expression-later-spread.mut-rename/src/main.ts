import { streamText as streamAnswer } from "ai";
import { openai as provider } from "@ai-sdk/openai";
import { shouldTrace } from "./switches";

export async function respond(input: string, overrides: Record<string, unknown>) {
  const on = await shouldTrace(input);
  return streamAnswer({ // expect: AI-001 unresolved
    model: provider("gpt-4o-mini"),
    prompt: input,
    experimental_telemetry: { isEnabled: on },
    ...overrides,
  });
}
