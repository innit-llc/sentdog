import * as Sentry from "@sentry/browser";
export const replay = Sentry.replayIntegration({
  maskAllText: true,
});
export function signedIn(account) { Sentry.setUser({ id: account.id, email: account.email }); } // expect: ID-002 code
