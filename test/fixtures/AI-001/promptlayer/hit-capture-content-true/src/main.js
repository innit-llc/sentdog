import { configureTracing } from "promptlayer";

configureTracing({
  providers: ["openai"],
  captureContent: true, // expect: AI-001 code
});
