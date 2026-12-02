import posthog from "posthog-js";

posthog.init("key", { disable_session_recording: true }); // expect-init: posthog posthog-init

export default posthog;
