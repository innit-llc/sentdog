import * as promptlayer from "promptlayer";

const tracing = { providers: ["openai"] };
promptlayer.configureTracing(tracing); // expect: AI-001 unresolved
