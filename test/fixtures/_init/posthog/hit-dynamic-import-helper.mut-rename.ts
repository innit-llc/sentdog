import type { PostHog } from "posthog-js";

let analyticsClient: PostHog | undefined;
let analyticsLoading: Promise<PostHog> | undefined;

function getAnalytics() {
  analyticsLoading ??= import("posthog-js").then((mod) => (analyticsClient = mod.default));
  return analyticsLoading;
}

getAnalytics().then((sdk) => {
  sdk.init("phc_x", { person_profiles: "always", persistence: "cookie" }); // expect-init: posthog posthog-init
});

export function beginReplay(): void {
  analyticsClient?.startSessionRecording(); // expect-later: startSessionRecording
}
