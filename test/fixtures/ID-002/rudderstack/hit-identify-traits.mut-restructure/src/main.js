import { analytics } from "./analytics.js";
export function onSignedIn(account) {
  const traits = { name: account.displayName, plan: account.plan }; // expect: ID-002 code
  analytics.identify(traits);
}
