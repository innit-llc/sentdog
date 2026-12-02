import type { PostHog } from "posthog-js";

let posthogClient: PostHog | undefined;
let posthogLoading: Promise<PostHog> | undefined;

function loadPostHog() {
  posthogLoading ??= import("posthog-js").then((m) => (posthogClient = m.default));
  return posthogLoading;
}

loadPostHog().then((posthog) => {
  posthog.init("phc_x", { person_profiles: "always", persistence: "cookie" }); // expect-init: posthog posthog-init
});

export function startRecording(): void {
  posthogClient?.startSessionRecording(); // expect-later: startSessionRecording
}
