import { init } from "@sentry/node";

const pii = { sendDefaultPii: true }; // expect: ER-001 code
init({ dsn: process.env.SENTRY_DSN, ...pii }); // expect: AI-001 unresolved
