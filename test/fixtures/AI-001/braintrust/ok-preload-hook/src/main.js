import OpenAI from "openai";
import { initLogger } from "braintrust";

initLogger({ projectName: "assistant" });
export const client = new OpenAI();
