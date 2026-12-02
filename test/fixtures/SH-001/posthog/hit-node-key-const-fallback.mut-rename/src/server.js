import { PostHog as Analytics } from "posthog-node";
const DEFAULT_PROJECT_TOKEN = "phc_NodeFixtureToken0123456789abcdefghijklmnopq";
const token = process.env.ANALYTICS_TOKEN || DEFAULT_PROJECT_TOKEN; // expect: SH-001 code
export const tracker = new Analytics(token, { host: "https://us.i.posthog.com" });
