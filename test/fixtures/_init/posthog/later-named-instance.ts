import posthog from "posthog-js";

const second = posthog.init("key", { disable_session_recording: true }, "second"); // expect-init: posthog posthog-init

second?.startSessionRecording(); // expect-later: startSessionRecording
