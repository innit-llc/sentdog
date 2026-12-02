import * as Sentry from "@sentry/electron/renderer";

Sentry.init({
  replaysSessionSampleRate: 1.0,
  integrations: [Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true })],
});
