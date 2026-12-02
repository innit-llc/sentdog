import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function answer(question: string, options: { telemetry?: { isEnabled?: boolean } }) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: question, experimental_telemetry: options.telemetry }); // expect: AI-001 unresolved
  return text;
}
