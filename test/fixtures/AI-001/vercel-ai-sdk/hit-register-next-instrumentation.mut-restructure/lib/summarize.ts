import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function summarize(input: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: input });
  return text;
}
