import posthog from "posthog-js";

const OPTIONS = { api_host: "https://eu.i.posthog.com", opt_out_capturing_by_default: true };

export const analytics = {
  start: (): void => {
    posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", OPTIONS);
  },
};
