import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
export function backfill(rows) {
  for (const row of rows) {
    analytics.identify(row.id, {
      email: row.email, // expect: ID-002 unresolved
    });
  }
}
