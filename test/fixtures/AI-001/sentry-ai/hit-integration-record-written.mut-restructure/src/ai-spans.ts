import { openAIIntegration } from "@sentry/node";

const content = { recordInputs: true, recordOutputs: true }; // expect: AI-001 unresolved
export const aiSpans = openAIIntegration(content);
