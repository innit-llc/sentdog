import * as Sentry from "@sentry/node";
Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 1.0, integrations: [Sentry.openAIIntegration({ recordOutputs: true, recordInputs: true })] }); // expect: AI-001 unresolved
