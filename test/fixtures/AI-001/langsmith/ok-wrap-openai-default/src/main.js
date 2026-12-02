import OpenAI from "openai";
import { wrapOpenAI } from "langsmith/wrappers";

export const client = wrapOpenAI(new OpenAI());
