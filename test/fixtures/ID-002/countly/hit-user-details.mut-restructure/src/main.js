import Countly from "./metrics.js";
export function onSignedIn(account) {
  const profile = { username: account.handle, byear: account.birthYear }; // expect: ID-002 code
  Countly.user_details(profile);
}
