import { getAnalytics, setUserProperties } from "@react-native-firebase/analytics";
export function onLogin(user) {
  setUserProperties(getAnalytics(), { plan: user.plan, signupYear: "2024" });
}
