import OpenAI from "openai";
import { initLogger, wrapOpenAI } from "braintrust";

initLogger({ projectName: "assistant" });
export const client = wrapOpenAI(new OpenAI()); // expect: AI-001 unresolved
