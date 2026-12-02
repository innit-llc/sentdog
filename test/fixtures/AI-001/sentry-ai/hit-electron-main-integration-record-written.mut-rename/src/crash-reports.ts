import * as Reports from "@sentry/electron/main";

Reports.init({
  dsn: process.env.REPORTS_DSN,
  integrations: [Reports.openAIIntegration({ recordInputs: true, recordOutputs: false })], // expect: AI-001 unresolved
});
