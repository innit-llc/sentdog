import analytics from "posthog-js";

analytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, { api_host: "https://eu.i.posthog.com" });

export function ProfileFrame({ member }) {
  analytics.identify(member.uid, { email: member.mail }); // expect: ID-002 unresolved
  return null;
}
