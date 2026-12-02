import * as Sentry from "@sentry/browser";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" }); // expect-init: sentry sentry-init

// Draining the event queue is neither an init nor a later call of one.
export async function beforeExit(): Promise<void> {
  await Sentry.flush(2000);
}
