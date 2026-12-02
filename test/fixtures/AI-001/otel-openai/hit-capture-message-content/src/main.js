import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@opentelemetry/instrumentation-openai";

registerInstrumentations({
  instrumentations: [
    new OpenAIInstrumentation({
      captureMessageContent: true, // expect: AI-001 unresolved
    }),
  ],
});
