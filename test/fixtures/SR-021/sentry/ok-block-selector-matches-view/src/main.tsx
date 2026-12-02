import * as Sentry from "@sentry/react";
import { Charges } from "./billing/Charges";

Sentry.init({
  dsn: "https://public@o1.ingest.sentry.io/1",
  replaysSessionSampleRate: 0.1,
  integrations: [Sentry.replayIntegration({ maskAllText: false, block: [".billing"] })],
});

export const views = [Charges];
