import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com");
export function onSignedIn(account) {
  analytics.identify(account.id, { plan: account.plan, seats: account.seats });
  analytics.track("Signed In", { method: "password" });
}
