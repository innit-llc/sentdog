import Portkey from "portkey-ai";

const settings = { apiKey: process.env.PORTKEY_API_KEY, provider: "openai", traceID: "chat" };
export const portkey = new Portkey(settings); // expect: AI-001 vendor-default
