import { PostHog } from "posthog-node";
export class ServerAnalytics {
  constructor() {
    const enabled = process.env.TELEMETRY_DISABLED !== "true";
    const apiKey = process.env.POSTHOG_KEY ?? (enabled ? FALLBACK_KEY : null); // expect: SH-001 code
    this.client = apiKey ? new PostHog(apiKey, { host: "https://eu.i.posthog.com" }) : null;
  }
}
const FALLBACK_KEY = "phc_NodeFixtureToken0123456789abcdefghijklmnopq";
