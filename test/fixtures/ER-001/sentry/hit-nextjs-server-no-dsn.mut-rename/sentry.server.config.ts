import * as Observability from "@sentry/nextjs";
Observability.init({
  tracesSampleRate: 0.1,
  sendDefaultPii: true, // expect: ER-001 unresolved
});
