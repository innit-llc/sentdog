import { analytics } from "./analytics.js";
export function onLogin(user) {
  const profile = { name: user.fullName, plan: user.plan }; // expect: ID-002 code
  analytics.people.set(profile);
}
