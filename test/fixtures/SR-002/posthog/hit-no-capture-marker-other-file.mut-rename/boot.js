import tracker from "posthog-js";

tracker.init("phc_otherKey9876543210zyxwvutsrqponmlkjihgfed", {
  api_host: "https://us.i.posthog.com",
  session_recording: { maskAllInputs: false }, // expect: SR-002 unresolved
});
