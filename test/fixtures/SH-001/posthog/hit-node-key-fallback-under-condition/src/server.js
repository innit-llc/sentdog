import { PostHog } from "posthog-node";
const enabled = process.env.TELEMETRY_DISABLED !== "true";
const apiKey = process.env.POSTHOG_KEY ?? (enabled ? "phc_NodeFixtureToken0123456789abcdefghijklmnopq" : null); // expect: SH-001 code
export const client = apiKey ? new PostHog(apiKey, { host: "https://eu.i.posthog.com" }) : null;
