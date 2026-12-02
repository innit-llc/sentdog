import * as Sentry from "@sentry/nestjs";

if (process.env.SENTRY_DSN) {
  Sentry.init({ // expect-init: sentry sentry-init
    dsn: process.env.SENTRY_DSN,
    tracesSampleRate: 1.0,
  });
}
