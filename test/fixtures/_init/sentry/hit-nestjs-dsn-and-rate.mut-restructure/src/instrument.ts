import * as Sentry from "@sentry/nestjs";

const tracesSampleRate = 1.0;
const dsn = "https://public@o1.ingest.example.io/1";

Sentry.init({ dsn, tracesSampleRate }); // expect-init: sentry sentry-init
