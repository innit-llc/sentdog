import { AnalyticsBrowser } from "@segment/analytics-next";
const usage = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_WRITE_KEY });
export default usage;
