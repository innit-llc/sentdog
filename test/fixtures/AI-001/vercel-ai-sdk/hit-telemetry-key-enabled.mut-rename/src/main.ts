import { generateText as produce } from "ai";
import { openai as backend } from "@ai-sdk/openai";

export async function explain(subject: string) {
  const { text } = await produce({ // expect: AI-001 code
    model: backend("gpt-4o-mini"),
    prompt: `Explain: ${subject}`,
    telemetry: { isEnabled: true },
  });
  return text;
}
