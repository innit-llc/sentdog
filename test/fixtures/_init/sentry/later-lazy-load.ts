import * as Sentry from "@sentry/browser";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" }); // expect-init: sentry sentry-init

Sentry.lazyLoadIntegration("replayIntegration") // expect-later: lazyLoadIntegration
  .then((factory) => {
    // Runs only once the integration has loaded: the integration is a site of its own.
    Sentry.addIntegration(factory({ maskAllText: false })); // expect-init: sentry sentry-replay-integration
  });
