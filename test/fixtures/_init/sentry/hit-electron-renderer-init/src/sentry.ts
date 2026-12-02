import * as Sentry from "@sentry/electron/renderer";

Sentry.init({ tracesSampleRate: 0.1 }); // expect-init: sentry sentry-electron-renderer-init
