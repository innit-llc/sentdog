import { Laminar } from "@lmnr-ai/lmnr";
Laminar.initialize({ // expect: AI-001 unresolved
  projectApiKey: process.env.LMNR_PROJECT_API_KEY,
  disableBatch: true,
});
