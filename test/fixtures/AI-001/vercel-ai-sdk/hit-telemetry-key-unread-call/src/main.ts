import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { tracingFor } from "@acme/tracing";

export async function summarize(article: string) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Summarize: ${article}`,
    telemetry: tracingFor("summarize"), // expect: AI-001 unresolved
  });
  return text;
}
