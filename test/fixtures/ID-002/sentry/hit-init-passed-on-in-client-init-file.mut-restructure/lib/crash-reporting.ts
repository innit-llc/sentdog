import * as Sentry from "@sentry/nextjs";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/2" });

export const CRASH_REPORTING = true;
