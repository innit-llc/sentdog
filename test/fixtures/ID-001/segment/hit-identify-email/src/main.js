import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
export function onLogin(user) {
  analytics.identify(user.email, { plan: user.plan }); // expect: ID-001 code
}
