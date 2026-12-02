import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import "./instrument";

export async function reply(message: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: message });
  return text;
}
