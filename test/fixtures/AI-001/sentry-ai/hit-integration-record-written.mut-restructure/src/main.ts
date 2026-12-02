import * as Sentry from "@sentry/node";
import { aiSpans } from "./ai-spans";

Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 1.0, integrations: [aiSpans] });
