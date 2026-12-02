import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
function describeCompany(company) {
  amplitude.groupIdentify("company", company.id, new amplitude.Identify().set("name", company.name).set("email", company.billingEmail));
}
export function signedIn(account, company) {
  amplitude.identify(new amplitude.Identify().set("plan", account.plan).set("email", account.email)); // expect: ID-002 unresolved
  describeCompany(company);
}
