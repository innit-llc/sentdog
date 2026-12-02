import { instrumentOpenAiClient } from "@sentry/node";
import OpenAI from "openai";

export function makeClient() {
  const raw = new OpenAI({ maxRetries: 1 });
  return instrumentOpenAiClient(raw, { recordOutputs: true }); // expect: AI-001 unresolved
}
