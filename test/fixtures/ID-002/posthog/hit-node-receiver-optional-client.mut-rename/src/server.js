import { PostHog as Analytics } from "posthog-node";
const tracker = process.env.ANALYTICS_KEY ? new Analytics(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" }) : null;
export function afterSignIn(member) {
  tracker?.identify({ distinctId: member.id, properties: { email: member.email, tier: member.tier } }); // expect: ID-002 code
}
