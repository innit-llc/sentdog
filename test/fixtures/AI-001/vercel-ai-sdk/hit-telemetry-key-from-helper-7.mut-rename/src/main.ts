import { generateText as write } from "ai";
import { openai as model } from "@ai-sdk/openai";
import { spanOptions } from "./trace";

export async function compose(subject: string) {
  const { text } = await write({
    model: model("gpt-4o-mini"),
    prompt: `Draft a short note about ${subject}`,
    telemetry: spanOptions(subject), // expect: AI-001 unresolved
  });
  return text;
}
