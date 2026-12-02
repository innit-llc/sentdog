import * as ErrorTracking from "@sentry/browser";
ErrorTracking.init({
  dsn: "https://public@o1.ingest.example.io/1",
  replaysSessionSampleRate: 0.5,
  integrations: [ErrorTracking.replayIntegration({ maskAllText: false })], // expect: SR-001 code
});
