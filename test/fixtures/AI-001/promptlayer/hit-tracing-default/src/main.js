import { configureTracing } from "promptlayer";

configureTracing({ providers: ["openai"] }); // expect: AI-001 unresolved
