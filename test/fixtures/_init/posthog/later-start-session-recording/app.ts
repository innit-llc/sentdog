import posthog from "./lib/ph";

posthog.opt_in_capturing(); // expect-later: opt_in_capturing
posthog.startSessionRecording(); // expect-later: startSessionRecording
posthog.capture("consented");
