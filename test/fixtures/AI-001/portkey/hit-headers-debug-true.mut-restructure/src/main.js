import OpenAI from "openai";
import { createHeaders, PORTKEY_GATEWAY_URL } from "portkey-ai";

const headers = createHeaders({ provider: "openai", apiKey: process.env.PORTKEY_API_KEY, debug: true }); // expect: AI-001 code
export const client = new OpenAI({ baseURL: PORTKEY_GATEWAY_URL, defaultHeaders: headers });
