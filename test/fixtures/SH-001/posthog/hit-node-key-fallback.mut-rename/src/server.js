import { PostHog as Tracker } from "posthog-node";
export const tracker = new Tracker(process.env.ANALYTICS_TOKEN || "phc_NodeFixtureToken0123456789abcdefghijklmnopq", { host: "https://eu.i.posthog.com" }); // expect: SH-001 code
