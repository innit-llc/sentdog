import * as Sentry from "@sentry/electron/main";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  integrations: [Sentry.openAIIntegration({ recordInputs: true, recordOutputs: true })], // expect: AI-001 unresolved
});
