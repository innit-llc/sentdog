import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { spanSettings } from "@acme/tracing";

export async function condense(page: string) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Condense: ${page}`,
    telemetry: spanSettings("condense"), // expect: AI-001 unresolved
  });
  return text;
}
