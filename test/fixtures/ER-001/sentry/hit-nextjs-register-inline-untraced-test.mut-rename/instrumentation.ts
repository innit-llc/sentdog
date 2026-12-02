import * as Telemetry from "@sentry/nextjs";
import { telemetry } from "./config/telemetry";

export async function register() {
  if (!telemetry.active) return;
  Telemetry.init({
    dsn: process.env.NEXT_PUBLIC_TELEMETRY_DSN,
    tracesSampleRate: 0.1,
    sendDefaultPii: true, // expect: ER-001 code
  });
}
