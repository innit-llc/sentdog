import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
export async function outline(topic: string) { return (await generateText({ model: openai("gpt-4o-mini"), prompt: `Outline: ${topic}`, telemetry: { recordInputs: false, recordOutputs: false }, experimental_telemetry: { isEnabled: true } })).text; } // expect: AI-001 code
