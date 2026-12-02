import * as Sentry from "@sentry/react";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", integrations: [Sentry.replayIntegration()] }); // expect-init: sentry sentry-init
