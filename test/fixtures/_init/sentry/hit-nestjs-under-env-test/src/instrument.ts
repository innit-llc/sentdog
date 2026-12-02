import * as Sentry from "@sentry/nestjs";

if (process.env.SENTRY_DSN) {
  Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 1.0 }); // expect-init: sentry sentry-init
}
