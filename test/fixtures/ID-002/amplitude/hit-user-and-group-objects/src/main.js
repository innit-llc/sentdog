import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
export function signedIn(account, company) {
  const profile = new amplitude.Identify();
  profile.set("email", account.email); // expect: ID-002 unresolved
  profile.set("plan", account.plan);
  amplitude.identify(profile);

  const companyProfile = new amplitude.Identify();
  companyProfile.set("name", company.name);
  companyProfile.set("email", company.billingEmail);
  amplitude.groupIdentify("company", company.id, companyProfile);
}
