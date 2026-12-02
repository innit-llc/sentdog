import OpenAI from "openai";
import { observeOpenAI } from "@langfuse/openai";
export const client = observeOpenAI( // expect: AI-001 unresolved
  new OpenAI(),
  { sessionId: "chat" },
);
