import { PostHog as Tracker } from "posthog-node";
const tracker = new Tracker(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
export function seedProfiles(list) {
  for (const m of list) tracker.identify({ distinctId: m.uid, properties: { email: m.mail } }); // expect: ID-002 unresolved
}
