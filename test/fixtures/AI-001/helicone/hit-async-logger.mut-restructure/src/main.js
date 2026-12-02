import OpenAI from "openai";
import { HeliconeAsyncLogger } from "@helicone/async";

const providers = { openAI: OpenAI };
const settings = { apiKey: process.env.HELICONE_API_KEY, providers };
new HeliconeAsyncLogger(settings).init(); // expect: AI-001 unresolved
