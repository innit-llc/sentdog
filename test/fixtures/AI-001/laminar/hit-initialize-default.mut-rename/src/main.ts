import { Laminar as Tracing } from "@lmnr-ai/lmnr";

Tracing.initialize({ projectApiKey: process.env.TRACING_KEY }); // expect: AI-001 unresolved
