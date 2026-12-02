import { streamText } from "ai";
import { openai } from "@ai-sdk/openai";

export function chat(prompt: string) {
  return streamText({ model: openai("gpt-4o-mini"), prompt, experimental_telemetry: { functionId: "chat" } });
}
