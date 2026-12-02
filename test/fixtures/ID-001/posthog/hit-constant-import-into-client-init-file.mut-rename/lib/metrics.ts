import posthog from "posthog-js";

export const METRICS_KEY = "phc_fixtureKey0123456789abcdefghijklmnopqrstuv";

export function startMetrics() {
  posthog.init(METRICS_KEY, { api_host: "https://eu.i.posthog.com" });
}
