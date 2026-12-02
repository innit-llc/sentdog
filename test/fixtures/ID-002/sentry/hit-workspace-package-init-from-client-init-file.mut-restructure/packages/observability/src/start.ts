import * as Sentry from "@sentry/nextjs";

export function startTelemetry(): void {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 });
}
