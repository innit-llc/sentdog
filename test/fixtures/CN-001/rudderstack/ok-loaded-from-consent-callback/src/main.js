import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
window.addEventListener("consent-granted", () => {
  analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com");
});
