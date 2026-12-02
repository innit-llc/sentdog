import { PromptLayer as Prompts } from "promptlayer";

const registry = new Prompts({ apiKey: process.env.PL_KEY });
export const llm = new registry.OpenAI(); // expect: AI-001 code
