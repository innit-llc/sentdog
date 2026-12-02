import posthog from "posthog-js";

export function startProductStats() {
  posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", {
    api_host: "https://eu.i.posthog.com",
    opt_out_capturing_by_default: true,
  });
}
