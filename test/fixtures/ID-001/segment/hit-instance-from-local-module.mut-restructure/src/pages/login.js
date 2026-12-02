import t from "../lib/usage.js";
export function onLogin(user) {
  const { email } = user;
  t.identify(email); // expect: ID-001 code
}
