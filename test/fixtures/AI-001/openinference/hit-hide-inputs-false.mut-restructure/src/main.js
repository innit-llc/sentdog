import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@arizeai/openinference-instrumentation-openai";

const traceConfig = { hideOutputs: true, hideInputs: false }; // expect: AI-001 code
registerInstrumentations({ instrumentations: [new OpenAIInstrumentation({ traceConfig })] });
