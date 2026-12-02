import { PostHog as Analytics } from "posthog-node";
const analytics = new Analytics(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
export function afterRegister(account) {
  analytics.capture({
    distinctId: account.email, // expect: ID-001 code
    event: "registered",
  });
}
