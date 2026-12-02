import * as Sentry from "@sentry/nextjs";

export const TELEMETRY_DSN = "https://public@o1.ingest.example.io/1";

export function bootTelemetry() {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/2" });
}
