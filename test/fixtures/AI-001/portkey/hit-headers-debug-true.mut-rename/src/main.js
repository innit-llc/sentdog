import Llm from "openai";
import { createHeaders as gatewayHeaders, PORTKEY_GATEWAY_URL as GATEWAY } from "portkey-ai";

export const llm = new Llm({
  baseURL: GATEWAY,
  defaultHeaders: gatewayHeaders({ provider: "openai", apiKey: process.env.GW_KEY, debug: true }), // expect: AI-001 code
});
