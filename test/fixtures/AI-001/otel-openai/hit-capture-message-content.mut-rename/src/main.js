import { registerInstrumentations as register } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation as ModelCalls } from "@opentelemetry/instrumentation-openai";

register({
  instrumentations: [
    new ModelCalls({
      captureMessageContent: true, // expect: AI-001 unresolved
    }),
  ],
});
