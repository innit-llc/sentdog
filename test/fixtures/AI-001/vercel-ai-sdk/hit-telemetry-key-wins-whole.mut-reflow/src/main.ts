import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
export async function tag(note: string) { return (await generateText({ model: openai("gpt-4o-mini"), prompt: `Tag: ${note}`, experimental_telemetry: { recordInputs: false, recordOutputs: false }, telemetry: { isEnabled: true } })).text; } // expect: AI-001 code
