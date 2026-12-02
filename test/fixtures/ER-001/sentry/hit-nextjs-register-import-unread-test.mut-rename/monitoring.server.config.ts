import * as Monitoring from "@sentry/nextjs";

Monitoring.init({
  dsn: process.env.MONITORING_DSN,
  tracesSampleRate: 0.1,
  sendDefaultPii: true, // expect: ER-001 unresolved
});
