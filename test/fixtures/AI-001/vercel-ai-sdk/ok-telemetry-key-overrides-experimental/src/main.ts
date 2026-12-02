import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function tag(note: string) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Tag: ${note}`,
    telemetry: { isEnabled: true, recordInputs: false, recordOutputs: false },
    experimental_telemetry: { isEnabled: true },
  });
  return text;
}
