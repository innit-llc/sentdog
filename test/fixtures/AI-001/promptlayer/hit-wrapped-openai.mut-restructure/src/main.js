import { PromptLayer } from "promptlayer";

const pl = new PromptLayer({ apiKey: process.env.PROMPTLAYER_API_KEY });
export const clients = {
  chat: new pl.Anthropic(), // expect: AI-001 code
};
