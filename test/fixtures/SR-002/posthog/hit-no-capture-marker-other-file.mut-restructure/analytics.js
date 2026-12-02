import posthog from "posthog-js";

const recording = { maskAllInputs: false }; // expect: SR-002 unresolved

export function setUpAnalytics() {
  posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com", session_recording: recording });
}
