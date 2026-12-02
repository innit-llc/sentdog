import * as Sentry from "@sentry/nextjs";
Sentry.init({
  tracesSampleRate: 0.1,
  sendDefaultPii: true, // expect: ER-001 unresolved
});
