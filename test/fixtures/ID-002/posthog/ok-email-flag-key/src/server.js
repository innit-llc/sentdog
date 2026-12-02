import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onLogin(user) {
  client.identify({ distinctId: user.id, properties: { emailVerified: user.verified, hasEmail: user.hasAddress, plan: user.plan } });
}
