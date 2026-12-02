import branch from "branch-sdk";
const key = "key_live_fixture00000000000000000000";
branch.init(key, {});
export function onLogin(user) {
  const identity = user.email; // expect: ID-001 code
  branch.setIdentity(identity);
}
