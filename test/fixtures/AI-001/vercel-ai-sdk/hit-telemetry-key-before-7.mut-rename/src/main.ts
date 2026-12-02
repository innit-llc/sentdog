import { generateText as draft } from "ai";
import { openai as engine } from "@ai-sdk/openai";

export async function plan(goal: string) {
  const { text } = await draft({ // expect: AI-001 code
    model: engine("gpt-4o-mini"),
    prompt: `Plan: ${goal}`,
    experimental_telemetry: { isEnabled: true },
    telemetry: { recordInputs: false, recordOutputs: false },
  });
  return text;
}
