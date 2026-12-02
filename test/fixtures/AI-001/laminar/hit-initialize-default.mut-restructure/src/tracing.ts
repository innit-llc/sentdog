import { Laminar } from "@lmnr-ai/lmnr";

const settings = { projectApiKey: process.env.LMNR_PROJECT_API_KEY, disableBatch: false };
Laminar.initialize(settings); // expect: AI-001 unresolved
