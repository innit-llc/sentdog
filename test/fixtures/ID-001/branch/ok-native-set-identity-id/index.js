import branch from "react-native-branch";
export function onLogin(user) {
  branch.setIdentity(user.id);
}
