import { generateText as infer } from "ai";
import { openai as vendorModel } from "@ai-sdk/openai";

export async function label(entry: string) {
  const { text } = await infer({ // expect: AI-001 code
    model: vendorModel("gpt-4o-mini"),
    prompt: `Label: ${entry}`,
    telemetry: { isEnabled: true },
    experimental_telemetry: { recordInputs: false, recordOutputs: false },
  });
  return text;
}
