import * as Sentry from "@sentry/node";
import OpenAI from "openai";

Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 1.0 }); // expect: AI-001 sdk-default

export const client = Sentry.instrumentOpenAiClient(new OpenAI()); // expect: AI-001 unresolved
