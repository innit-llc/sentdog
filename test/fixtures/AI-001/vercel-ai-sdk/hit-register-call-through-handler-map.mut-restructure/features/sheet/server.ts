import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

function makeHandler(kind: string, create: (title: string) => Promise<string>) {
  return { kind, create };
}

export const sheetHandler = makeHandler("sheet", async (title) => {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: title });
  return text;
});
