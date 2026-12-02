import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function summarize(text: string) {
  const { text: summary } = await generateText({ // expect: AI-001 code
    model: openai("gpt-4o-mini"),
    prompt: `Summarize: ${text}`,
    experimental_telemetry: { isEnabled: true },
  });
  return summary;
}
