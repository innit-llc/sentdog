import OpenAI from "openai";
import { observeOpenAI } from "@langfuse/openai";

const raw = new OpenAI();
const traceSettings = { traceName: "answer", userId: "system" };
export function client() {
  return observeOpenAI(raw, traceSettings); // expect: AI-001 unresolved
}
