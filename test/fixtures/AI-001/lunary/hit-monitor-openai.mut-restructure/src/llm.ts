import OpenAI from "openai";
import { monitorOpenAI } from "lunary/openai";

const raw = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
export const client = monitorOpenAI(raw); // expect: AI-001 sdk-default
