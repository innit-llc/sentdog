import { registerInstrumentations as attach } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation as CompletionSpans } from "@arizeai/openinference-instrumentation-openai";

attach({
  instrumentations: [
    new CompletionSpans({
      traceConfig: {
        hideInputs: false, // expect: AI-001 code
        hideOutputs: true,
      },
    }),
  ],
});
