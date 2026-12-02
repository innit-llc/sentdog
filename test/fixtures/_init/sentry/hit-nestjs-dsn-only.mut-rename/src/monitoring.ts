import * as Monitor from "@sentry/nestjs";

Monitor.init({ dsn: "https://public@o1.ingest.example.io/1" }); // expect-init: sentry sentry-init
