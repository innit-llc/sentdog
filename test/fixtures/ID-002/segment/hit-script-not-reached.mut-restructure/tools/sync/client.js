import { AnalyticsBrowser } from "@segment/analytics-next";
export const analytics = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
export const send = (row) => analytics.identify(row.id, { email: row.email }); // expect: ID-002 unresolved
