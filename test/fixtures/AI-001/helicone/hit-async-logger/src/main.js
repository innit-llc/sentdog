import OpenAI from "openai";
import { HeliconeAsyncLogger } from "@helicone/async";

const logger = new HeliconeAsyncLogger({ apiKey: process.env.HELICONE_API_KEY, providers: { openAI: OpenAI } }); // expect: AI-001 unresolved
logger.init();
