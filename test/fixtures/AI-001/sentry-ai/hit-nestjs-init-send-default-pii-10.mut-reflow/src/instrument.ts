import * as Sentry from "@sentry/nestjs";
Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 1.0, sendDefaultPii: true }); // expect: AI-001 sdk-default expect: ER-001 code
