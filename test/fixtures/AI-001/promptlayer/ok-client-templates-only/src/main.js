import { PromptLayer } from "promptlayer";

const pl = new PromptLayer({ apiKey: process.env.PROMPTLAYER_API_KEY });
export const template = await pl.templates.get("welcome");
