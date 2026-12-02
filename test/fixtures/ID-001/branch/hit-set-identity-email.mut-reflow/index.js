import branch from "branch-sdk";
branch.init(
  "key_live_fixture00000000000000000000",
);
export function onLogin(user) {
  branch.setIdentity(
    user.email, // expect: ID-001 code
  );
}
