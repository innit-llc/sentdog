import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import * as tracing from "@acme/tracing";

const model = openai("gpt-4o-mini");

export const summarize = async (article: string) =>
  (
    await generateText({
      model,
      prompt: `Summarize: ${article}`,
      telemetry: tracing.settings({ name: "summarize" }), // expect: AI-001 unresolved
    })
  ).text;
