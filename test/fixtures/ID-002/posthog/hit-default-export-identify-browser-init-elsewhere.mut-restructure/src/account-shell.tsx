import posthog from "posthog-js";

const options = { api_host: "https://eu.i.posthog.com" };
posthog.init(import.meta.env.VITE_POSTHOG_KEY, options);

function traitsOf(account) {
  return { email: account.email }; // expect: ID-002 unresolved
}

export function AccountShell({ account }) {
  posthog.identify(account.id, traitsOf(account));
  return null;
}
