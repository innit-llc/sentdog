import type { PostHog } from "posthog-js";

let posthogClient: PostHog | undefined;
let posthogLoading: Promise<PostHog> | undefined;

const loadPostHog = () =>
  (posthogLoading ??= import("posthog-js").then((m) => {
    posthogClient = m.default;
    return m.default;
  }));

const posthog = await loadPostHog();
posthog.init("phc_x", { person_profiles: "always", persistence: "cookie" }); // expect-init: posthog posthog-init

export function startRecording(): void {
  if (posthogClient) posthogClient.startSessionRecording(); // expect-later: startSessionRecording
}
