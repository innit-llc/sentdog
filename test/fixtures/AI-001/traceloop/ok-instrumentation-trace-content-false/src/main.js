import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { OpenAIInstrumentation } from "@traceloop/instrumentation-openai";

registerInstrumentations({ instrumentations: [new OpenAIInstrumentation({ traceContent: false })] });
