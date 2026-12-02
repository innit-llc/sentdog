import Portkey from "portkey-ai";

const options = { apiKey: process.env.PORTKEY_API_KEY, provider: "openai" };
const routing = process.env.PORTKEY_CONFIG;
if (routing) options["config"] = JSON.parse(routing);

export const client = new Portkey(options); // expect: AI-001 vendor-default
