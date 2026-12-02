import { generateText as runModel } from "ai";
import { openai as vendor } from "@ai-sdk/openai";

export const noteAssistant = {
  draft: async (topic: string) => {
    const { text } = await runModel({ model: vendor("gpt-4o-mini"), prompt: topic });
    return text;
  },
};
