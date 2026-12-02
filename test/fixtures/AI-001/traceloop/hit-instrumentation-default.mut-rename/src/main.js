import { registerInstrumentations as attach } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation as ChatSpans } from "@traceloop/instrumentation-openai";

attach({
  instrumentations: [new ChatSpans()], // expect: AI-001 sdk-default
});
