import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load(
  { writeKey: import.meta.env.VITE_SEGMENT_KEY },
  { initialPageview: false },
);
export function onLogin(user) {
  analytics.identify(
    user.email, // expect: ID-001 code
    { plan: user.plan },
  );
}
