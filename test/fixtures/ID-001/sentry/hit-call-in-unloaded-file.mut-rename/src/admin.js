import * as Errors from "@sentry/browser";
export function switchAccount(target) {
  Errors.setUser({ id: target.email }); // expect: ID-001 unresolved
}
