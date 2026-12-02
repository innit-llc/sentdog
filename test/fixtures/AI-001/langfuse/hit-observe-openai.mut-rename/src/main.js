import Llm from "openai";
import { observeOpenAI as traced } from "@langfuse/openai";

export const llm = traced(new Llm(), { traceName: "reply" }); // expect: AI-001 unresolved
