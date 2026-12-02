import { configureTracing } from "promptlayer";
configureTracing({ // expect: AI-001 unresolved
  providers: ["openai"],
});
