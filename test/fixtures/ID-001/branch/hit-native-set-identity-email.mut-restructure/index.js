import branch from "react-native-branch";
export function onLogin(user) {
  const who = user.email; // expect: ID-001 unresolved
  return branch.setIdentity(who);
}
