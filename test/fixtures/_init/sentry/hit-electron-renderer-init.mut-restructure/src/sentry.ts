import { init } from "@sentry/electron/renderer";

export function setUpReporting(): void {
  init({ tracesSampleRate: 0.1 }); // expect-init: sentry sentry-electron-renderer-init
}

setUpReporting();
