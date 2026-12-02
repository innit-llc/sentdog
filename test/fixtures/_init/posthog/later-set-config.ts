import posthog from "posthog-js";

posthog.init("key", { disable_session_recording: true }); // expect-init: posthog posthog-init

posthog.set_config({ disable_session_recording: false }); // expect-later: set_config
