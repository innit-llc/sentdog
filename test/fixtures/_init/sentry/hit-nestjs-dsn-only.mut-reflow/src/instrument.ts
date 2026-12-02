import * as Sentry from "@sentry/nestjs";

Sentry.init({ // expect-init: sentry sentry-init
  dsn: "https://public@o1.ingest.example.io/1",
});
