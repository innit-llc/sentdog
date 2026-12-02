import posthog from "posthog-js";

const options = { api_host: "https://eu.i.posthog.com" };

posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", options);

export const ANALYTICS_READY = true;
