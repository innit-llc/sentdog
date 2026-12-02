import OpenAI from "openai";
import { wrapOpenAI } from "weave";
export const client = wrapOpenAI( // expect: AI-001 sdk-default
  new OpenAI(),
);
