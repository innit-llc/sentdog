import posthog from "posthog-js";

posthog.init("key", { disable_session_recording: true }); // expect-init: posthog posthog-init

// Runs only on one path, so it never raises certainty: it is a site of its own, with its condition.
if (window.location.pathname === "/support") {
  posthog.set_config({ disable_session_recording: false }); // expect-init: posthog posthog-init expect-later: set_config
}
