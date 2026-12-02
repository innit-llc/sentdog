import { analytics } from "./segment.js";
export function onLogin(user) {
  const { email } = user;
  analytics.identify(email); // expect: ID-001 code
}
