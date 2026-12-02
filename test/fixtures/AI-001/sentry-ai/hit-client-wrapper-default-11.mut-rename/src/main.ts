import { init as setup, instrumentOpenAiClient as traceClient } from "@sentry/node";
import Llm from "openai";

setup({ dsn: process.env.APP_DSN, tracesSampleRate: 0.3 }); // expect: AI-001 sdk-default

export const llm = traceClient(new Llm()); // expect: AI-001 unresolved
