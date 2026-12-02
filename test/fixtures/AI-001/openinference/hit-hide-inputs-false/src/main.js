import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@arizeai/openinference-instrumentation-openai";

registerInstrumentations({
  instrumentations: [
    new OpenAIInstrumentation({
      traceConfig: {
        hideInputs: false, // expect: AI-001 code
        hideOutputs: true,
      },
    }),
  ],
});
