import posthog from "posthog-js";

export function AccountShell({ account }) {
  posthog.identify(
    account.id,
    {
      email: account.email, // expect: ID-002 unresolved
    },
  );
  return null;
}
