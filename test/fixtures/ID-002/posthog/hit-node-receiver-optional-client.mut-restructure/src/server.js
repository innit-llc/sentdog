import { PostHog } from "posthog-node";
const enabled = process.env.POSTHOG_KEY !== undefined;
const client = enabled && new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onLogin(user) {
  const properties = { email: user.email, plan: user.plan }; // expect: ID-002 code
  if (client) client.identify({ distinctId: user.id, properties });
}
