import * as Sentry from "@sentry/nestjs";

const dsn = process.env.SENTRY_DSN;
if (dsn !== undefined && dsn !== "") Sentry.init({ dsn, tracesSampleRate: 1.0 }); // expect-init: sentry sentry-init
