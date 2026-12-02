import { AppsFlyer } from "react-native-appsflyer";
AppsFlyer.init({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export async function onLogin(user) {
  const params = { customerId: user.email }; // expect: ID-001 code
  await AppsFlyer.setCustomerUserId(params);
}
