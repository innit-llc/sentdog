import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function summarize(article: string, tracing: object) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Summarize: ${article}`,
    telemetry: { ...tracing, functionId: "summarize" }, // expect: AI-001 unresolved
  });
  return text;
}
