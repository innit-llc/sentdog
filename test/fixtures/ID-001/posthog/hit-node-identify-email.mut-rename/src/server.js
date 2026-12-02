import { PostHog as Tracker } from "posthog-node";
const tracker = new Tracker(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
export function registerAccount(account) {
  tracker.identify({ distinctId: account.email, properties: { tier: account.tier } }); // expect: ID-001 code
}
