import { usage } from "../lib/usage.js";
export function onLogin(user) {
  usage.identify(user.email, { plan: user.plan }); // expect: ID-001 code
}
