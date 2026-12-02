import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

const silent = { recordInputs: false, recordOutputs: false };
const on = { isEnabled: true };

export async function outline(topic: string) {
  const request = { model: openai("gpt-4o-mini"), prompt: `Outline: ${topic}`, telemetry: silent, experimental_telemetry: on };
  return (await generateText(request)).text; // expect: AI-001 code
}
