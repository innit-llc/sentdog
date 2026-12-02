import * as Errors from "@sentry/node";

Errors.init({ // expect: AI-001 sdk-default
  dsn: process.env.ERRORS_DSN,
  tracesSampleRate: 0.5,
  sendDefaultPii: true, // expect: ER-001 code
});

import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

export async function reply(message: string) {
  const { text } = await generateText({ model: openai("gpt-4o-mini"), prompt: message });
  return text;
}
