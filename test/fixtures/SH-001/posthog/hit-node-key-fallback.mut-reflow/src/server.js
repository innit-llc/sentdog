import { PostHog } from "posthog-node";
export const client = new PostHog(
  process.env.POSTHOG_KEY ||
    "phc_NodeFixtureToken0123456789abcdefghijklmnopq", // expect: SH-001 code
  { host: "https://eu.i.posthog.com" },
);
