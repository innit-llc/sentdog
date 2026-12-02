import { Anthropic } from "@posthog/ai";
import { PostHog } from "posthog-node";

const phClient = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export const claude = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, posthog: phClient }); // expect: AI-001 unresolved
