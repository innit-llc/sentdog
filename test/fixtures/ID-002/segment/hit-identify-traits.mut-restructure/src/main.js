import { analytics } from "./segment.js";
export function onLogin(user) {
  const traits = { name: user.fullName, plan: user.plan }; // expect: ID-002 code
  analytics.identify(traits);
}
