import { init as boot, vercelAIIntegration as aiTracing } from "@sentry/node";
import { generateText as ask } from "ai";
import { openai as model } from "@ai-sdk/openai";

boot({
  dsn: process.env.ERRORS_DSN,
  tracesSampleRate: 0.2,
  integrations: [aiTracing()], // expect: AI-001 unresolved
});

export async function answer(input: string) {
  const { text } = await ask({ model: model("gpt-4o-mini"), prompt: input });
  return text;
}
