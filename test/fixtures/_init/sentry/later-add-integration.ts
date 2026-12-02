import * as Sentry from "@sentry/browser";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" }); // expect-init: sentry sentry-init

Sentry.addIntegration(Sentry.replayIntegration({ maskAllText: false })); // expect-later: addIntegration
