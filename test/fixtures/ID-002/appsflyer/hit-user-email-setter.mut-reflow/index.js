import { AppsFlyer } from "react-native-appsflyer";
AppsFlyer.init({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export async function onProfile(user) {
  await AppsFlyer.setUserEmail({
    email: user.address, // expect: ID-002 code
  });
}
