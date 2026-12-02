import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
export function seedProfiles(list) {
  for (const m of list) analytics.identify(m.uid, { email: m.mail }); // expect: ID-002 unresolved
}
