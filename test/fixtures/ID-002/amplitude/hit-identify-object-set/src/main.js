import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
export function signedIn(account) {
  const profile = new amplitude.Identify();
  profile.set("email", account.email); // expect: ID-002 unresolved
  profile.set("name", account.name);
  profile.set("plan", account.plan);
  amplitude.identify(profile);
}
