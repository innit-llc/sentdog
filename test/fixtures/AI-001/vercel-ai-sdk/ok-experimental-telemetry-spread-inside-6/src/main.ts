import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function classify(ticket: string, spans: object) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Classify this support ticket: ${ticket}`,
    experimental_telemetry: { ...spans, functionId: "classify" },
  });
  return text;
}
