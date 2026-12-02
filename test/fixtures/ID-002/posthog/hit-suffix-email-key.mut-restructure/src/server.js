import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onLogin(user) {
  const properties = { workEmailAddress: user.work, plan: user.plan }; // expect: ID-002 unresolved
  client.identify({ distinctId: user.id, properties });
}
