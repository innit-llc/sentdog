import { withTracing as traced } from "@posthog/ai/vercel";
import { openai as provider } from "@ai-sdk/openai";
import { PostHog as Ph } from "posthog-node";

const client = new Ph(process.env.PH_KEY ?? "", { host: "https://eu.i.posthog.com" });

export const chat = traced(provider("gpt-4o-mini"), client, { posthogTraceId: "chat", posthogPrivacyMode: false }); // expect: AI-001 unresolved
