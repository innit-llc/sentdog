import { init } from "@sentry/nestjs";

const tracing = { tracesSampleRate: 1.0 };
init({ dsn: process.env.SENTRY_DSN, ...tracing, sendDefaultPii: true }); // expect: AI-001 sdk-default expect: ER-001 code
