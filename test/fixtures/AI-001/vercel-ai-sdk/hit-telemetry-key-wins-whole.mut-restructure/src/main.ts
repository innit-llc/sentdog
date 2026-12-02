import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

const quiet = { recordInputs: false, recordOutputs: false };
const traced = { isEnabled: true };

export async function tag(note: string) {
  const request = { model: openai("gpt-4o-mini"), prompt: `Tag: ${note}`, experimental_telemetry: quiet, telemetry: traced };
  return (await generateText(request)).text; // expect: AI-001 code
}
