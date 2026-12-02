import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function describe(item: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: `Describe: ${item}`, telemetry: { isEnabled: false } });
  return text;
}
