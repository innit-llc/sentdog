import OpenAI from "openai"; import { monitorOpenAI } from "lunary/openai";
export const client = monitorOpenAI( // expect: AI-001 sdk-default
  new OpenAI({ apiKey: process.env.OPENAI_API_KEY }),
);
