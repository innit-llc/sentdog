import Attribution from "react-native-appsflyer";
Attribution.init({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export async function onAccount(account) {
  await Attribution.setUserEmail({ email: account.address }); // expect: ID-002 code
}
