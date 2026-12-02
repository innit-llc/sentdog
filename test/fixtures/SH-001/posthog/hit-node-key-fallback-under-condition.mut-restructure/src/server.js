import { PostHog } from "posthog-node";
function readKey(enabled) {
  return process.env.POSTHOG_KEY ?? (enabled ? ("phc_NodeFixtureToken0123456789abcdefghijklmnopq") : undefined); // expect: SH-001 code
}
const key = readKey(process.env.TELEMETRY_DISABLED !== "true");
export const client = key === undefined ? null : new PostHog(key, { host: "https://eu.i.posthog.com" });
