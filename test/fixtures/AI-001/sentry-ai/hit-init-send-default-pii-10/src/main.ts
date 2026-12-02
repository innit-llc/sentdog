import * as Sentry from "@sentry/node";

Sentry.init({ // expect: AI-001 sdk-default
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
  sendDefaultPii: true, // expect: ER-001 code
});

import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function reply(message: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: message });
  return text;
}
