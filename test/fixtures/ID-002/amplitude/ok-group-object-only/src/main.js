import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
export function companyChanged(company) {
  const companyProfile = new amplitude.Identify();
  companyProfile.set("name", company.name);
  companyProfile.setOnce("email", company.billingEmail);
  amplitude.groupIdentify("company", company.id, companyProfile);
}
