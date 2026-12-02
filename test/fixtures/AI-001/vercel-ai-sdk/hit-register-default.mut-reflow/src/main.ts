import { generateText, registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";
import { openai } from "@ai-sdk/openai";
registerTelemetry( // expect: AI-001 sdk-default
  new OpenTelemetry(),
);
export const answer = async (question: string) => (await generateText({ model: openai("gpt-4o-mini"), prompt: question })).text;
