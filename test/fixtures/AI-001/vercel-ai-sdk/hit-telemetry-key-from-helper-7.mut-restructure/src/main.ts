import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { withTracing } from "./trace";

export async function draft(topic: string) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Draft a short note about ${topic}`,
    ...withTracing(process.env.TRACE_CONTENT === "1"),
  });
  return text;
}
