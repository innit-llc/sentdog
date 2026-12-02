import { getAnalytics, setUserProperties } from "@react-native-firebase/analytics";
export function onLogin(user) {
  setUserProperties(getAnalytics(), {
    plan: user.plan,
    email: user.email, // expect: ID-002 unresolved
  });
}
