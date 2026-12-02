import { PostHog } from "posthog-node";
const tracker = new PostHog(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
export function onAccountMerge(account, former) {
  tracker.alias({ distinctId: account.email, alias: former.id }); // expect: ID-001 code
}
