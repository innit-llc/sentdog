import * as Sentry from "@sentry/nextjs";

export function startMonitoring(integrations: unknown[]) {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", integrations });
}
