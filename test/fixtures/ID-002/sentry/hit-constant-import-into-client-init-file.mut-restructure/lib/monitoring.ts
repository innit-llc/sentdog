import { init } from "@sentry/nextjs";

export const MONITOR_DSN = "https://public@o1.ingest.example.io/1";

export const bootMonitoring = (): void => {
  init({ dsn: "https://public@o1.ingest.example.io/2" });
};
