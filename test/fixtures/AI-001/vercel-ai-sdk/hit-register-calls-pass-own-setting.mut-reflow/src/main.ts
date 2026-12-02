import { generateText, registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";
import { openai } from "@ai-sdk/openai";
registerTelemetry(new OpenTelemetry()); // expect: AI-001 unresolved
export async function answer(question: string, telemetry: { isEnabled?: boolean }) { return (await generateText({ model: openai("gpt-4o-mini"), prompt: question, telemetry })).text; } // expect: AI-001 unresolved
