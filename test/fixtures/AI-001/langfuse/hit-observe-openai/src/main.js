import OpenAI from "openai";
import { observeOpenAI } from "@langfuse/openai";

export const client = observeOpenAI(new OpenAI()); // expect: AI-001 unresolved
