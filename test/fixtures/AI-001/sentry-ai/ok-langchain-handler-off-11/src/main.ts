import * as Sentry from "@sentry/node";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
  dataCollection: { genAI: { inputs: false, outputs: false } },
});

export const handler = Sentry.createLangChainCallbackHandler({ recordInputs: false, recordOutputs: false });
