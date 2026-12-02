import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

const observe = { functionId: "describe", isEnabled: true };

function options(item: string) {
  return { model: openai("gpt-4o-mini"), prompt: `Describe: ${item}`, telemetry: observe };
}

export async function describe(item: string) {
  const result = await generateText(options(item)); // expect: AI-001 code
  return result.text;
}
