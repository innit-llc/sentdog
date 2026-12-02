import { AnalyticsBrowser } from "@segment/analytics-next";
let instance = null;
export const analytics = new Proxy({}, {
  get(_target, prop) {
    if (instance === null) instance = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_SEGMENT_KEY });
    return instance[prop];
  },
});
