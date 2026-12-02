import { Client } from "langsmith";

export const tracingClient = new Client({
  apiKey: process.env.LANGSMITH_API_KEY,
  hideInputs: true,
  hideOutputs: true,
});
