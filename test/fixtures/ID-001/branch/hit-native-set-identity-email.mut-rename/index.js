import links from "react-native-branch";
export async function afterSignIn(member) {
  links.setIdentity(member.emailAddress); // expect: ID-001 unresolved
}
