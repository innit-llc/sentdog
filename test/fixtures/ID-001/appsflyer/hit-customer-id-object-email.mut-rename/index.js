import Attribution from "react-native-appsflyer";
Attribution.init({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export async function signedIn(account) {
  await Attribution.setCustomerUserId({ customerId: account.email }); // expect: ID-001 code
}
