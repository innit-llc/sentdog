import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { LangChainInstrumentation } from "@arizeai/openinference-instrumentation-langchain";

export function chainInstrumentation() {
  const instrumentation = new LangChainInstrumentation({ instrumentationConfig: { enabled: true } }); // expect: AI-001 unresolved
  return instrumentation;
}

registerInstrumentations({ instrumentations: [chainInstrumentation()] });
