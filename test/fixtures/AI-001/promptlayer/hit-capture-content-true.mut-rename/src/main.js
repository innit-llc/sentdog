import { configureTracing as setupSpans } from "promptlayer";

setupSpans({
  providers: ["anthropic"],
  captureContent: true, // expect: AI-001 code
});
