import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
function profileOf(account) {
  return new amplitude.Identify()
    .set("tier", account.tier)
    .set("email", account.email); // expect: ID-002 unresolved
}
export function signedIn(account) {
  amplitude.identify(profileOf(account));
}
