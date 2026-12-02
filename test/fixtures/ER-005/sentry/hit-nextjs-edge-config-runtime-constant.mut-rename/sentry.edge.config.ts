import * as Errors from "@sentry/nextjs";

Errors.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.05,
  integrations: [Errors.captureConsoleIntegration({ levels: ["warn", "error"] })], // expect: ER-005 unresolved
});
