import * as Sentry from "@sentry/nextjs";
import { once } from "./once";

export const MONITORING_RELEASE = "2026.11";

export const startMonitoring = once(function boot() {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", release: MONITORING_RELEASE });
});
