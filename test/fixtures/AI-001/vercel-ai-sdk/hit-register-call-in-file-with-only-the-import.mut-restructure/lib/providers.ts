import { openai } from "@ai-sdk/openai";

export const draftModel = () => openai("gpt-4o-mini");
