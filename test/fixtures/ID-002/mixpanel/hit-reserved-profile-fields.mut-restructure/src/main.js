import { analytics } from "./analytics.js";
export function onLogin(me) {
  const profile = { $email: me.email, plan: me.plan }; // expect: ID-002 code
  analytics.people.set_once(profile);
}
