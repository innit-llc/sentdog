import { init } from "@sentry/nextjs";

init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 0.05,
  sendDefaultPii: true, // expect: ER-001 unresolved
});
