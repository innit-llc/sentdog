import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function tag(note: string) {
  const { text } = await generateText({ // expect: AI-001 code
    model: openai("gpt-4o-mini"),
    prompt: `Tag: ${note}`,
    telemetry: { isEnabled: true },
    experimental_telemetry: { recordInputs: false, recordOutputs: false },
  });
  return text;
}
