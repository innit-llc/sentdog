import { init } from "@sentry/bun";

export function start(): void {
  init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 1.0 }); // expect-init: sentry sentry-init
}

start();
