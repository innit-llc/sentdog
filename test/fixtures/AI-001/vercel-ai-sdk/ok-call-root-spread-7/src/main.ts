import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { spanSettings } from "./spans";

export async function translate(phrase: string) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Translate to French: ${phrase}`,
    ...spanSettings("translate"),
  });
  return text;
}
