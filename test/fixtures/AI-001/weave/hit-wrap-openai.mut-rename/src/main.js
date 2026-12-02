import OpenAI from "openai";
import * as traces from "weave";

export const llm = traces.wrapOpenAI(new OpenAI()); // expect: AI-001 sdk-default
