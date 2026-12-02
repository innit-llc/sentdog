import { PostHog } from "posthog-node";
const key = process.env.POSTHOG_KEY ?? "phc_NodeFixtureToken0123456789abcdefghijklmnopq"; // expect: SH-001 code
export function makeClient() {
  return new PostHog(key, { host: "https://eu.i.posthog.com" });
}
export const client = makeClient();
