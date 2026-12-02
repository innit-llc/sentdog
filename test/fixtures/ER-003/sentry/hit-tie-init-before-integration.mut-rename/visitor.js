import * as Watch from "@sentry/browser";
export const recorder = Watch.replayIntegration({ maskAllText: true });
export function keep() {
  Watch.setContext("session", { cookie: document.cookie }); // expect: ER-003 unresolved
}
