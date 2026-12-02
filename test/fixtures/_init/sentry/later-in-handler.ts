import * as Sentry from "@sentry/browser";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration()] }); // expect-init: sentry sentry-init

// Runs only when the button is clicked, so it never raises certainty: a site of its own.
document.querySelector("#record")?.addEventListener("click", () => {
  Sentry.getReplay()?.start(); // expect-init: sentry sentry-init expect-later: getReplay.start
});
