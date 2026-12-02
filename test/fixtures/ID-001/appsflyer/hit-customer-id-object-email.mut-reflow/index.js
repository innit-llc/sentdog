import { AppsFlyer } from "react-native-appsflyer";
AppsFlyer.init({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export async function onLogin(user) {
  await AppsFlyer.setCustomerUserId({
    customerId: user.email, // expect: ID-001 code
  });
}
