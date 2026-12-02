import { withTracing } from "@posthog/ai/vercel"; import { openai } from "@ai-sdk/openai"; import { PostHog } from "posthog-node";
const phClient = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });
export const model = withTracing(openai("gpt-4o-mini"), phClient, {
  posthogPrivacyMode: false, // expect: AI-001 unresolved
  posthogTraceId: "summaries",
});
