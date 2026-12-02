import { RudderAnalytics as Pipeline } from "@rudderstack/analytics-js";
export const pipeline = new Pipeline();
pipeline.load(import.meta.env.VITE_PIPELINE_KEY, "https://collect.example.org", {
  consentManagement: { provider: "custom", enabled: true },
  preConsent: { events: { delivery: "immediate" }, enabled: true }, // expect: CN-001 code
});
