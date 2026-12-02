import { replayIntegration } from "@sentry/vue";

// Handed to an init this file does not show.
export const replay = replayIntegration({ maskAllInputs: false }); // expect-init: sentry sentry-replay-integration
