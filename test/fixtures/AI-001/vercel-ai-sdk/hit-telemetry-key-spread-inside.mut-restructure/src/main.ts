import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function summarize(article: string, tracing: object) {
  const telemetry = { ...tracing, functionId: "summarize" };
  const result = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Summarize: ${article}`,
    telemetry, // expect: AI-001 unresolved
  });
  return result.text;
}
