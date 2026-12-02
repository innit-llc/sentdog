import { PostHog } from "posthog-node";
export const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export const send = (row) => client.identify({ distinctId: row.id, properties: { email: row.email } }); // expect: ID-002 unresolved
