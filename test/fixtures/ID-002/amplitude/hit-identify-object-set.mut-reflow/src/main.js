import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });

export function signedIn(account) {
  const profile = new amplitude.Identify();
  profile.set(
    "email", // expect: ID-002 unresolved
    account.email,
  );
  profile.set(
    "name",
    account.name,
  );
  amplitude.identify(profile);
}
