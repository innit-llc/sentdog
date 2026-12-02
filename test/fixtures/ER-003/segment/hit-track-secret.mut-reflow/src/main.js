import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
export function onReset(form) {
  analytics.track("Password Reset", {
    step: 2,
    password: form.password, // expect: ER-003 code
  });
}
