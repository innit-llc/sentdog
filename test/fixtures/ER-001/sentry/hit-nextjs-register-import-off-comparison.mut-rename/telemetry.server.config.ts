import * as Telemetry from "@sentry/nextjs";

Telemetry.init({
  dsn: process.env.TELEMETRY_DSN,
  tracesSampleRate: 0.1,
  sendDefaultPii: true, // expect: ER-001 unresolved
});
