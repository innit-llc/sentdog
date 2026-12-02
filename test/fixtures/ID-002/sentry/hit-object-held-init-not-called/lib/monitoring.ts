import * as Sentry from "@sentry/nextjs";

export const monitoring = {
  release: "2026.11",
  start() {
    Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", release: "2026.11" });
  },
};
