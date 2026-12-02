import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
analytics.load( // expect: CN-001 sdk-default
  import.meta.env.VITE_RS_WRITE_KEY,
  "https://events.example.com",
  {
    consentManagement: { enabled: true, provider: "custom" },
  },
);
