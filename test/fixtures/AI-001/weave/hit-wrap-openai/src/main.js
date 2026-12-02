import OpenAI from "openai";
import * as weave from "weave";

export const client = weave.wrapOpenAI(new OpenAI()); // expect: AI-001 sdk-default
