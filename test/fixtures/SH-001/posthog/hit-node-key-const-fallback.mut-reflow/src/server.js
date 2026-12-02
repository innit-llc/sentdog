import { PostHog } from "posthog-node";

const FALLBACK_KEY =
  "phc_NodeFixtureToken0123456789abcdefghijklmnopq";

const apiKey =
  process.env.POSTHOG_KEY ??
  FALLBACK_KEY; // expect: SH-001 code

export const client = new PostHog(apiKey, {
  host: "https://eu.i.posthog.com",
});
