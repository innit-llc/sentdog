import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function digest(doc: string, spanOptions: object) {
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Digest: ${doc}`,
    telemetry: { ...spanOptions, functionId: "digest" }, // expect: AI-001 unresolved
  });
  return text;
}
