import { PostHog as ProductAnalytics } from "posthog-node";
let shared;
export function tracking() {
  if (!shared && process.env.ANALYTICS_KEY) {
    shared = new ProductAnalytics(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
  }
  return shared;
}
