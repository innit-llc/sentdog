import analytics from "posthog-js";

export function ProfileFrame({ member }) {
  analytics.identify(member.uid, { email: member.mail }); // expect: ID-002 unresolved
  return null;
}
