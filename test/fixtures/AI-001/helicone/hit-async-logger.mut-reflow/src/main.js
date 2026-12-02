import OpenAI from "openai";
import { HeliconeAsyncLogger } from "@helicone/async";
const logger = new HeliconeAsyncLogger({ // expect: AI-001 unresolved
  apiKey: process.env.HELICONE_API_KEY,
  providers: { openAI: OpenAI },
});
logger.init();
