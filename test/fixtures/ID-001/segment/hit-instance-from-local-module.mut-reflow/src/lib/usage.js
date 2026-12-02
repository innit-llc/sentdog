import {
  AnalyticsBrowser,
} from "@segment/analytics-next";

export const usage = AnalyticsBrowser.load({
  writeKey: import.meta.env.VITE_WRITE_KEY,
});
