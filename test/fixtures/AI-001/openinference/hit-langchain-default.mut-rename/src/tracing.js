import { registerInstrumentations as register } from "@opentelemetry/instrumentation";
import { LangChainInstrumentation as ChainSpans } from "@arizeai/openinference-instrumentation-langchain";

register({
  instrumentations: [
    new ChainSpans(), // expect: AI-001 unresolved
  ],
});
