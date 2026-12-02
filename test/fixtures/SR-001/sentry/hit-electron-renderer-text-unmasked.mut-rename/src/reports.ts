import * as Reports from "@sentry/electron/renderer";

Reports.init({
  replaysSessionSampleRate: 0.5,
  integrations: [Reports.replayIntegration({ maskAllText: false })], // expect: SR-001 code
});
