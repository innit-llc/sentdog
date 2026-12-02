import branch from "react-native-branch";
export function onLogin(user) {
  branch.setIdentity(
    user.email, // expect: ID-001 unresolved
  );
}
