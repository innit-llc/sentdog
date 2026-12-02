import attribution from "react-native-appsflyer";
attribution.initSdk({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export function signedIn(account) {
  attribution.setCustomerUserId(account.email); // expect: ID-001 code
}
