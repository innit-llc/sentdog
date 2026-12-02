import Gateway from "portkey-ai";

export const gateway = new Gateway({ apiKey: process.env.GATEWAY_KEY, provider: "anthropic" }); // expect: AI-001 vendor-default
