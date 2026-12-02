import { configureTracing } from "promptlayer";

const keepText = true; // expect: AI-001 code
const tracing = {
  providers: ["openai"],
  captureContent: keepText,
};
configureTracing(tracing);
