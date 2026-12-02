import posthog from "posthog-js";

function traitsOf(account) {
  return { email: account.email }; // expect: ID-002 unresolved
}

export function AccountShell({ account }) {
  posthog.identify(account.id, traitsOf(account));
  return null;
}
