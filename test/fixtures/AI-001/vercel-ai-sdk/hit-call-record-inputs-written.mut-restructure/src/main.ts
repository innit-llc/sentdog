import { streamText } from "ai";
import { openai } from "@ai-sdk/openai";

const keepPrompts = { recordInputs: true }; // expect: AI-001 code
const telemetry = { isEnabled: true, ...keepPrompts };

export function answer(question: string) {
  const settings = { model: openai("gpt-4o-mini"), prompt: question, experimental_telemetry: telemetry };
  return streamText(settings);
}
