import * as Sentry from "@sentry/node";

const integrations = [Sentry.vercelAIIntegration()]; // expect: AI-001 unresolved
Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 1.0, integrations });
