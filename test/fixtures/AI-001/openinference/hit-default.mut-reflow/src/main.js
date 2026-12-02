import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@arizeai/openinference-instrumentation-openai";
registerInstrumentations({ instrumentations: [new OpenAIInstrumentation({ traceConfig: {} })] }); // expect: AI-001 unresolved
