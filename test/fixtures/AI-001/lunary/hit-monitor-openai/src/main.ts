import OpenAI from "openai";
import { monitorOpenAI } from "lunary/openai";

export const client = monitorOpenAI(new OpenAI({ apiKey: process.env.OPENAI_API_KEY })); // expect: AI-001 sdk-default
