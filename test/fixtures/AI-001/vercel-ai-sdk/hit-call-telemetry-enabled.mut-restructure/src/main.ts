import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

const tracing = { isEnabled: true, functionId: "summarize" };

function request(text: string) {
  return { model: openai("gpt-4o-mini"), prompt: `Summarize: ${text}`, experimental_telemetry: tracing };
}

export async function summarize(text: string) {
  const out = await generateText(request(text)); // expect: AI-001 code
  return out.text;
}
