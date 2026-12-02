import appsFlyer from "react-native-appsflyer";
appsFlyer.initSdk({ devKey: process.env.AF_DEV_KEY, appId: "id000000000" });
export function onLogin(user) {
  appsFlyer.setCustomerUserId(
    user.email, // expect: ID-001 code
    () => {},
  );
}
