import { getAnalytics, setUserProperties } from "@react-native-firebase/analytics";
const analytics = getAnalytics();
export function onLogin(user) {
  const props = { email: user.email, plan: user.plan }; // expect: ID-002 unresolved
  return setUserProperties(analytics, props);
}
