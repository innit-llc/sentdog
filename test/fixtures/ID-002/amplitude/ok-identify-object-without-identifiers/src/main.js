import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
export function signedIn(account) {
  const profile = new amplitude.Identify();
  profile.set("plan", account.plan);
  profile.setOnce("signupMonth", account.signupMonth);
  amplitude.identify(profile);
}
