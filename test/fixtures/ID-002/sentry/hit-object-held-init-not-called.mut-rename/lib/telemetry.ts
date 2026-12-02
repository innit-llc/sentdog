import * as Sentry from "@sentry/nextjs";

export const telemetry = {
  buildTag: "b-311",
  boot() {
    Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", release: "b-311" });
  },
};
