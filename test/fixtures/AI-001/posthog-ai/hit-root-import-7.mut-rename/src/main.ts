import { Anthropic as Assistant } from "@posthog/ai";
import { PostHog as Events } from "posthog-node";

const events = new Events(process.env.EVENTS_KEY ?? "", { host: "https://eu.i.posthog.com" });

export const helper = new Assistant({ apiKey: process.env.HELPER_KEY, posthog: events }); // expect: AI-001 unresolved
