import * as Sentry from "@sentry/browser";

Sentry.init({
  dsn: "https://public@o1.ingest.example.io/1",
  replaysSessionSampleRate: 0.5,
  integrations: [
    Sentry.replayIntegration({
      maskAllText: false, // expect: SR-001 code
    }),
  ],
});
