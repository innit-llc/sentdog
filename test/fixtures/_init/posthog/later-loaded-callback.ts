import posthog from "posthog-js";

posthog.init("key", { // expect-init: posthog posthog-init
  opt_out_capturing_by_default: true,
  loaded: (ph) => {
    ph.opt_in_capturing(); // expect-later: opt_in_capturing
    ph.startSessionRecording(); // expect-later: startSessionRecording
    ph.capture("loaded");
  },
});
