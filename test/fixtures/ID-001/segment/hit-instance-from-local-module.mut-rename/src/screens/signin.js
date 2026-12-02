import { client as m } from "../lib/metrics.js";
export function handleSignIn(account) {
  m.identify(account.email, { tier: account.tier }); // expect: ID-001 code
}
