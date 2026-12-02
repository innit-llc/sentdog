import * as Sentry from "@sentry/nestjs";

Sentry.init({ // expect: AI-001 sdk-default
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
  sendDefaultPii: true, // expect: ER-001 code
});
