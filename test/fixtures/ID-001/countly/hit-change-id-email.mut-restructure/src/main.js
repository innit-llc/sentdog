import Countly from "./metrics.js";
export function onSignedIn(account) {
  const { email } = account;
  Countly.change_id(email, true); // expect: ID-001 code
}
