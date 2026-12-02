import { AnalyticsBrowser } from "@customerio/cdp-analytics-browser";
export const cio = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_CIO_WRITE_KEY });
