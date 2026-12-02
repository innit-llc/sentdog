import { init, replayIntegration } from "@sentry/electron/renderer";

const replay = replayIntegration({ maskAllText: false }); // expect: SR-001 code
init({ replaysSessionSampleRate: 1.0, integrations: [replay] });
