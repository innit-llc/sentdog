import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onLogin(user) {
  client.identify({ distinctId: user.id, properties: { email: user.email, plan: user.plan } }); // expect: ID-002 code
}
