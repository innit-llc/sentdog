import { PostHog } from "posthog-node";
export const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com", flushAt: 1 });
