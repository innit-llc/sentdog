import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com", {
  preConsent: {
    enabled: true,
    events: {
      delivery: "immediate", // expect: CN-001 code
    },
  },
  consentManagement: { enabled: true, provider: "custom" },
});
