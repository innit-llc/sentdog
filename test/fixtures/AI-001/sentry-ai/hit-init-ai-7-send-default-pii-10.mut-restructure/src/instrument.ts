import { init } from "@sentry/node";

const tracing = { tracesSampleRate: 1.0 };
init({ dsn: process.env.SENTRY_DSN, ...tracing, sendDefaultPii: true }); // expect: AI-001 unresolved expect: ER-001 code
