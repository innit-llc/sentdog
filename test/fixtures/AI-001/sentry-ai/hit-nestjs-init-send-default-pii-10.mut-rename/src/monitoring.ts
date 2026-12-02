import * as Monitoring from "@sentry/nestjs";

Monitoring.init({ // expect: AI-001 sdk-default
  dsn: process.env.ERRORS_DSN,
  tracesSampleRate: 0.25,
  sendDefaultPii: true, // expect: ER-001 code
});
