import * as Sentry from "@sentry/browser";
export function impersonate(user) {
  Sentry.setUser({ id: user.email }); // expect: ID-001 unresolved
}
