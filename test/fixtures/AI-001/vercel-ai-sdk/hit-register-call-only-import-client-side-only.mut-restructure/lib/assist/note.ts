import { generateText } from "ai";
import { openai } from "../models";

function makeAssistant(kind: string, draft: (topic: string) => Promise<string>) {
  return { kind, draft };
}

export const noteAssistant = makeAssistant("note", async (topic) => {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: topic });
  return text;
});
