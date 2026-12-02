import { OpenAI } from "@posthog/ai/openai"; import { PostHog } from "posthog-node";
const phClient = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" }); export const llm = new OpenAI({ // expect: AI-001 unresolved
  apiKey: process.env.OPENAI_API_KEY,
  posthog: phClient,
});
