import * as Monitor from "@sentry/nextjs";

Monitor.init({
  dsn: process.env.NEXT_PUBLIC_MONITOR_DSN,
  tracesSampleRate: 0.25,
  integrations: [Monitor.captureConsoleIntegration({ levels: ["error", "warn"] })], // expect: ER-005 code
});
