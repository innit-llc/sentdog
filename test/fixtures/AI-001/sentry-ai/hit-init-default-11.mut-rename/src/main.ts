import * as Monitoring from "@sentry/node";

Monitoring.init({ // expect: AI-001 sdk-default
  dsn: process.env.ERRORS_DSN,
  tracesSampleRate: 0.25,
});

import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function reply(message: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: message });
  return text;
}
