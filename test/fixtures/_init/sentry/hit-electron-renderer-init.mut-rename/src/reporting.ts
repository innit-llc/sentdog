import * as Reporting from "@sentry/electron/renderer";

Reporting.init({ tracesSampleRate: 0.25 }); // expect-init: sentry sentry-electron-renderer-init
