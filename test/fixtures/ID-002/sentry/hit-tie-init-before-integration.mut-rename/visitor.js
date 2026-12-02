import * as Watch from "@sentry/browser";
export const recorder = Watch.replayIntegration({ maskAllText: true });
export function loggedIn(member) {
  Watch.setUser({ id: member.id, email: member.email }); // expect: ID-002 code
}
