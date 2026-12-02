import { analytics } from "./analytics.js";
export function onSignedIn(account) {
  const { email } = account;
  analytics.identify(email); // expect: ID-001 code
}
