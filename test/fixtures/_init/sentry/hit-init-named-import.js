import { init, replayIntegration } from "@sentry/browser";

const replay = replayIntegration({ blockAllMedia: false });

init({ dsn: "https://public@o1.ingest.example.io/1", integrations: [replay] }); // expect-init: sentry sentry-init
