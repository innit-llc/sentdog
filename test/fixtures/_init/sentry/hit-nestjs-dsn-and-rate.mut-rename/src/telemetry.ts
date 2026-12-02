import * as ErrorTracking from "@sentry/nestjs";

ErrorTracking.init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.5 }); // expect-init: sentry sentry-init
