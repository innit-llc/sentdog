import posthog from "posthog-js";

posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", {
  api_host: "https://eu.i.posthog.com",
  session_recording: { maskAllInputs: false }, // expect: SR-002 unresolved
});
