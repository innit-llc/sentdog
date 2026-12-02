import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com", {
  preConsent: { enabled: true, events: { delivery: "buffer" } },
  consentManagement: { enabled: true, provider: "custom" },
});
export function onConsentGiven(ids) {
  analytics.consent({ consentManagement: { allowedConsentIds: ids } });
}
