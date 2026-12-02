import { PostHog as Tracker } from "posthog-node";
const tracker = new Tracker(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
export function startSession(member) {
  tracker.identify({ distinctId: member.uid, properties: { email: member.contact, tier: member.tier } }); // expect: ID-002 code
}
