import { OpenAI as TracedOpenAI } from "@posthog/ai/openai";
import { PostHog as Analytics } from "posthog-node";

const analytics = new Analytics(process.env.ANALYTICS_KEY ?? "", { host: "https://eu.i.posthog.com" });

export const model = new TracedOpenAI({ apiKey: process.env.LLM_KEY, posthog: analytics }); // expect: AI-001 unresolved
