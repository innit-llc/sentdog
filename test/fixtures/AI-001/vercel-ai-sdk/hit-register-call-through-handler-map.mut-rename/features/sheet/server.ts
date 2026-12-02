import { generateText as runModel } from "ai";
import { openai as vendor } from "@ai-sdk/openai";

export const sheetHandler = {
  create: async (title: string) => {
    const { text } = await runModel({ model: vendor("gpt-4o-mini"), prompt: title });
    return text;
  },
};
