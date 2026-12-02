import { analytics } from "./tracking.js";
export function afterSignIn(member) {
  analytics.identify(member.id, { email: member.email, tier: member.tier }); // expect: ID-002 unresolved
}
