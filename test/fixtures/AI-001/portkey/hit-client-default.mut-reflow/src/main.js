import Portkey from "portkey-ai";
export const portkey = new Portkey({ // expect: AI-001 vendor-default
  apiKey: process.env.PORTKEY_API_KEY,
  provider: "openai",
});
