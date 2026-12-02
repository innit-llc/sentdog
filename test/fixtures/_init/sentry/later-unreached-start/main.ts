import * as Sentry from "@sentry/browser";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration()] }); // expect-init: sentry sentry-init

Sentry.getReplay()?.flush(); // expect-later: getReplay.flush
