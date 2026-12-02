import * as Sentry from "@sentry/nextjs";

export default startMonitoring;

export const MONITORING_RELEASE = "2026.11";

function startMonitoring(): void {
  const options = { dsn: "https://public@o1.ingest.example.io/1", release: MONITORING_RELEASE };
  Sentry.init(options);
}
