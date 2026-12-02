import Provider from "openai";
import { monitorOpenAI as watch } from "lunary/openai";

export const llm = watch(new Provider({ apiKey: process.env.PROVIDER_KEY })); // expect: AI-001 sdk-default
