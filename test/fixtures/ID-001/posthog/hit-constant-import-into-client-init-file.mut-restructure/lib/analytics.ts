import posthog from "posthog-js";

const ANALYTICS_KEY = "phc_fixtureKey0123456789abcdefghijklmnopqrstuv";

const startAnalytics = (): void => {
  posthog.init(ANALYTICS_KEY, { api_host: "https://eu.i.posthog.com" });
};

export { ANALYTICS_KEY, startAnalytics };
