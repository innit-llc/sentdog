import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function reply(message: string) {
  return (await generateText({ model: openai("gpt-4o-mini"), prompt: message })).text;
}
