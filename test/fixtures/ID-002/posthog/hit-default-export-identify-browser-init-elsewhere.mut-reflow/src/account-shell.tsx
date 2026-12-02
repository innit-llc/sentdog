import posthog from "posthog-js";

posthog.init(
  import.meta.env.VITE_POSTHOG_KEY,
  {
    api_host: "https://eu.i.posthog.com",
  },
);

export function AccountShell({ account }) {
  posthog.identify(
    account.id,
    {
      email: account.email, // expect: ID-002 unresolved
    },
  );
  return null;
}
