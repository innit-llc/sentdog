import { PostHogSpanProcessor } from "@posthog/ai/otel";

export const processor = new PostHogSpanProcessor({ projectToken: process.env.POSTHOG_KEY ?? "", host: "https://eu.i.posthog.com" });
