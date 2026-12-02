import { getAnalytics as analyticsOf, setUserProperties as setProps } from "@react-native-firebase/analytics";
export function afterSignIn(member) {
  setProps(analyticsOf(), { tier: member.tier, email: member.contactEmail }); // expect: ID-002 unresolved
}
