import { streamText as stream } from "ai";
import { openai as provider } from "@ai-sdk/openai";

export function reply(message: string) {
  return stream({
    model: provider("gpt-4o-mini"),
    prompt: message,
    experimental_telemetry: {
      isEnabled: true,
      recordInputs: true, // expect: AI-001 code
    },
  });
}
