import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function outline(topic: string) {
  const { text } = await generateText({ // expect: AI-001 code
    model: openai("gpt-4o-mini"),
    prompt: `Outline: ${topic}`,
    experimental_telemetry: { isEnabled: true },
    telemetry: { recordInputs: false, recordOutputs: false },
  });
  return text;
}
