import * as Tracker from "@sentry/nextjs";

Tracker.init({
  dsn: process.env.NEXT_PUBLIC_MONITOR_DSN,
  tracesSampleRate: 0.25,
  integrations: [Tracker.captureConsoleIntegration({ levels: ["error", "warn"] })], // expect: ER-005 unresolved
});
