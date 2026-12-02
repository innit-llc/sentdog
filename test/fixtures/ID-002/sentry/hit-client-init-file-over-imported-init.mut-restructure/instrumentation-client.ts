import * as Sentry from "@sentry/nextjs";

const options = { dsn: "https://public@o1.ingest.example.io/2" };
Sentry.init(options);
