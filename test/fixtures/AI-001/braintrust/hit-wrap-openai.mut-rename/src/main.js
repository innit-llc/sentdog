import Llm from "openai";
import { initLogger as startLog, wrapOpenAI as traceClient } from "braintrust";

startLog({ projectName: "helper" });
export const llm = traceClient(new Llm()); // expect: AI-001 unresolved
