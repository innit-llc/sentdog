import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
export function onLogin(user) {
  analytics.identify(user.id, { plan: user.plan, seats: user.seats });
  analytics.track("Signed In", { source: "web" });
}
