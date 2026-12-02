import { PostHog as Analytics } from "posthog-node";
const shareUsage = process.env.SHARE_USAGE === "1";
const token = process.env.ANALYTICS_TOKEN || (shareUsage && "phc_NodeFixtureToken0123456789abcdefghijklmnopq"); // expect: SH-001 code
export const tracker = token ? new Analytics(token, { host: "https://us.i.posthog.com" }) : undefined;
