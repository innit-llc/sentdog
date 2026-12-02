import * as Sentry from "@sentry/nextjs";

export function bootTelemetry(integrations: unknown[]) {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", integrations });
}
