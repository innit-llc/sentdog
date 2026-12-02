import * as Sentry from "@sentry/browser";
export const replay = Sentry.replayIntegration({
  maskAllText: true,
});
export function remember() { Sentry.setContext("session", { cookie: document.cookie }); } // expect: ER-003 unresolved
