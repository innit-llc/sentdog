import { RudderAnalytics } from "@rudderstack/analytics-js";
const preConsent = { enabled: true, events: { delivery: "immediate" } }; // expect: CN-001 code
const consentManagement = { enabled: true, provider: "custom" };
export const analytics = new RudderAnalytics();
analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com", { preConsent, consentManagement });
