import { generateText as runModel } from "ai";
import { openai as provider } from "@ai-sdk/openai";

export async function condense(input: string) {
  const { text: result } = await runModel({ // expect: AI-001 code
    model: provider("gpt-4o-mini"),
    prompt: `Condense: ${input}`,
    experimental_telemetry: { isEnabled: true },
  });
  return result;
}
