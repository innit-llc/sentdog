import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export const sheetHandler = {
  create: async (title: string) => {
    const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: title });
    return text;
  },
};
