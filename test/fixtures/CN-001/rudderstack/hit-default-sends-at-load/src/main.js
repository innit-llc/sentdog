import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com"); // expect: CN-001 sdk-default
