import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { LangChainInstrumentation } from "@arizeai/openinference-instrumentation-langchain";

registerInstrumentations({
  instrumentations: [
    new LangChainInstrumentation(), // expect: AI-001 unresolved
  ],
});
