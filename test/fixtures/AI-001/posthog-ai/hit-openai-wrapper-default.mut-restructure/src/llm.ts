import { OpenAI } from "@posthog/ai/openai";
import { phClient } from "./analytics";

export function makeClient() {
  const options = { apiKey: process.env.OPENAI_API_KEY, posthog: phClient };
  return new OpenAI(options); // expect: AI-001 unresolved
}
