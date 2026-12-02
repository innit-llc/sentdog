import * as Sentry from "@sentry/electron/renderer";

Sentry.init({ // expect-init: sentry sentry-electron-renderer-init
  tracesSampleRate: 0.1,
});
