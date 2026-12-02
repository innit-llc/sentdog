import * as Sentry from "@sentry/react";
import { Statement } from "./account/Statement";

Sentry.init({
  dsn: "https://public@o1.ingest.sentry.io/1",
  replaysSessionSampleRate: 0.1,
  integrations: [Sentry.replayIntegration({ maskAllText: false, mask: [".statement"] })],
});

export const views = [Statement];
