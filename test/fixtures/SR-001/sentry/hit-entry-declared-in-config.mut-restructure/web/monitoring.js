import { init, replayIntegration } from "@sentry/browser";
const replay = replayIntegration({ maskAllText: false }); // expect: SR-001 code
init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.5, integrations: [replay] });
export function startMonitoring() {}
