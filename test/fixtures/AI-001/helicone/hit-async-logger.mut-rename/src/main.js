import Llm from "openai";
import { HeliconeAsyncLogger as CallLog } from "@helicone/async";

const calls = new CallLog({ apiKey: process.env.CALL_LOG_KEY, providers: { openAI: Llm } }); // expect: AI-001 unresolved
calls.init();
