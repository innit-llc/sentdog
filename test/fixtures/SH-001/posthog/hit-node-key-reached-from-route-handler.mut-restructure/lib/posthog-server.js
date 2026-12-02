import { PostHog } from "posthog-node";
const key = process.env.POSTHOG_KEY || "phc_RouteFixtureTokn0123456789abcdefghijklmnopq"; // expect: SH-001 code
export const client = new PostHog(key, { host: "https://eu.i.posthog.com" });
