import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@traceloop/instrumentation-openai";

registerInstrumentations({
  instrumentations: [new OpenAIInstrumentation()], // expect: AI-001 sdk-default
});
