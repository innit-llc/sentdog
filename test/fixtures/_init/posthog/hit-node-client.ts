import { PostHog } from "posthog-node";

export const server = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com", flushAt: 1 }); // expect-init: posthog posthog-node-client
