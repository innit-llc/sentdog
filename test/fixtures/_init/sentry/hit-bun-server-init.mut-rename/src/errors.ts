import * as Reporter from "@sentry/bun";

Reporter.init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.2 }); // expect-init: sentry sentry-init
