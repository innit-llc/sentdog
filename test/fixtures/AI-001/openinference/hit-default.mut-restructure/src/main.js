import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@arizeai/openinference-instrumentation-openai";

const spans = new OpenAIInstrumentation({ traceConfig: { base64ImageMaxLength: 1000 } }); // expect: AI-001 unresolved
registerInstrumentations({ instrumentations: [spans] });
