import { withTracing } from "@posthog/ai/vercel";
import { openai } from "@ai-sdk/openai";
import { phClient } from "./analytics";

const tracing = { posthogTraceId: "summaries", posthogPrivacyMode: false }; // expect: AI-001 unresolved

export const model = withTracing(openai("gpt-4o-mini"), phClient, tracing);
