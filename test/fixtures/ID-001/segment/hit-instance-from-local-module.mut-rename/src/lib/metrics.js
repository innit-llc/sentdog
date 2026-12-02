import { AnalyticsBrowser } from "@segment/analytics-next";
export const client = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_METRICS_KEY });
