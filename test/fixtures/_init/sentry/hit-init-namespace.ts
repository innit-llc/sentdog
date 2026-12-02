import * as Sentry from "@sentry/react";

Sentry.init({ // expect-init: sentry sentry-init
  dsn: "https://public@o1.ingest.example.io/1",
  replaysSessionSampleRate: 0.1,
  integrations: [Sentry.replayIntegration({ maskAllText: false })],
});
