import { configureTracing as setupSpans } from "promptlayer";

setupSpans({ providers: ["anthropic"] }); // expect: AI-001 unresolved
