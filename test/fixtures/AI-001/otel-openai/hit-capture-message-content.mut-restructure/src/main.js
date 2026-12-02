import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@opentelemetry/instrumentation-openai";

const modelCallSettings = {
  captureMessageContent: true, // expect: AI-001 unresolved
};
const instrumentation = new OpenAIInstrumentation(modelCallSettings);
registerInstrumentations({ instrumentations: [instrumentation] });
