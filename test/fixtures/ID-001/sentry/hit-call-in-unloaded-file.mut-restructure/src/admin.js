import { setUser } from "@sentry/browser";
export function impersonate(user) {
  const identity = { id: user.email }; // expect: ID-001 unresolved
  setUser(identity);
}
