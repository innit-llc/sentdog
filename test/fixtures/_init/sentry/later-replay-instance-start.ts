import * as Sentry from "@sentry/browser";

const replay = new Sentry.Replay({ sessionSampleRate: 0 });

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", integrations: [replay] }); // expect-init: sentry sentry-init

replay.start(); // expect-later: start
