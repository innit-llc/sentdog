import { analytics } from "./analytics.js";
export function onLogin(user) {
  analytics.identify(user.email); // expect: ID-001 code
}
