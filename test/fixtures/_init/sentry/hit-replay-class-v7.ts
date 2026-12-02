import * as Sentry from "@sentry/browser";
import { Replay } from "@sentry/browser";

const replay = new Replay({ maskAllText: false, sessionSampleRate: 0.5 });

Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", integrations: [replay] }); // expect-init: sentry sentry-init
