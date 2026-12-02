import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
export const describe = async (item: string) => (await generateText({ model: openai("gpt-4o-mini"), prompt: `Describe: ${item}`, telemetry: { isEnabled: true } })).text; // expect: AI-001 code
