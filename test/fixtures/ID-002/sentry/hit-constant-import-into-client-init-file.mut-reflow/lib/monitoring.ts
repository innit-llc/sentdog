import * as Sentry from "@sentry/nextjs"
export const MONITOR_DSN =
  "https://public@o1.ingest.example.io/1"
export function bootMonitoring() {
  Sentry.init({
    dsn: "https://public@o1.ingest.example.io/2",
  })
}
