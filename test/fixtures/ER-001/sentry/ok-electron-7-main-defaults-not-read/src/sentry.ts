import * as Sentry from "@sentry/electron/main";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 1.0 });
