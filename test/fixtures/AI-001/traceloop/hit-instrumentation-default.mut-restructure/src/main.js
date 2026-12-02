import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@traceloop/instrumentation-openai";

const chatSpans = new OpenAIInstrumentation({ enrichTokens: true }); // expect: AI-001 sdk-default
const list = [chatSpans];
registerInstrumentations({ instrumentations: list });
