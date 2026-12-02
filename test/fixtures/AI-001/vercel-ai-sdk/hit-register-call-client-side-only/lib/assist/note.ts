import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export const noteAssistant = {
  draft: async (topic: string) => {
    const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: topic });
    return text;
  },
};
