import { init, openAIIntegration } from "@sentry/electron/main";

const llm = openAIIntegration({ recordInputs: true, recordOutputs: true }); // expect: AI-001 unresolved
init({ dsn: process.env.SENTRY_DSN, integrations: [llm] });
