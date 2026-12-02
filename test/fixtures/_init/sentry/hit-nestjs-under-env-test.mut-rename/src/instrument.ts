import * as Tracker from "@sentry/nestjs";

if (process.env.ERROR_DSN) {
  Tracker.init({ dsn: process.env.ERROR_DSN, tracesSampleRate: 1.0 }); // expect-init: sentry sentry-init
}
