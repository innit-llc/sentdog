import { PostHog } from "posthog-node";
const analytics = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onSignIn(member) {
  analytics.identify({ distinctId: member.id, properties: { billing_email: member.billing, tier: member.tier } }); // expect: ID-002 unresolved
}
