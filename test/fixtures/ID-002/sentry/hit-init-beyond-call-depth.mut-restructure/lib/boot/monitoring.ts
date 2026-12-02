import * as Sentry from "@sentry/nextjs";

export function step0() {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" });
}
