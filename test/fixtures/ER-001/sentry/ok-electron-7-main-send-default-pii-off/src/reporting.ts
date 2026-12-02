import * as Sentry from "@sentry/electron/main";

export function startReporting(): void {
  Sentry.init({
    dsn: "https://public@o3.ingest.example.io/3",
    environment: "production",
    sendDefaultPii: false,
  });
}
