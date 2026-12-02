import * as Sentry from "@sentry/node";
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
  integrations: [Sentry.vercelAIIntegration()], // expect: AI-001 unresolved
});

export async function reply(message: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: message });
  return text;
}
