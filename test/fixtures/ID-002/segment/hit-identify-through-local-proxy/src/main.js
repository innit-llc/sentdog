import { analytics } from "./segment.js";
export function onLogin(user) {
  analytics.identify(user.id, { email: user.email, plan: user.plan }); // expect: ID-002 unresolved
}
