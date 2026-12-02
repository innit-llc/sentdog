import { init as startMonitoring, openAIIntegration as llmSpans } from "@sentry/node";

startMonitoring({
  dsn: process.env.MONITORING_DSN,
  tracesSampleRate: 0.5,
  integrations: [llmSpans({ recordInputs: true, recordOutputs: true })], // expect: AI-001 unresolved
});
