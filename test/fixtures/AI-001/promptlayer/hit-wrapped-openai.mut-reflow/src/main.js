import { PromptLayer } from "promptlayer";
const pl = new PromptLayer({
  apiKey: process.env.PROMPTLAYER_API_KEY,
});
export const client = new pl.OpenAI(); // expect: AI-001 code
