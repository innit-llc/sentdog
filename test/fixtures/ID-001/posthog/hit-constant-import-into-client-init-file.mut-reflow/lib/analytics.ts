import posthog from "posthog-js"
export const ANALYTICS_KEY =
  "phc_fixtureKey0123456789abcdefghijklmnopqrstuv"
export function startAnalytics() {
  posthog.init(ANALYTICS_KEY, {
    api_host: "https://eu.i.posthog.com",
  })
}
