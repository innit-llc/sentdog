import deepLinks from "branch-sdk";
deepLinks.init("key_live_fixture11111111111111111111", { no_journeys: true });
export function afterSignIn(member) {
  deepLinks.setIdentity(member.emailAddress, function () {}); // expect: ID-001 code
}
