import * as Sentry from "@sentry/nextjs";
import { monitoring } from "./config/monitoring";

export async function register() {
  if (!monitoring.enabled) return;
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    tracesSampleRate: 0.1,
    sendDefaultPii: true, // expect: ER-001 code
  });
}
