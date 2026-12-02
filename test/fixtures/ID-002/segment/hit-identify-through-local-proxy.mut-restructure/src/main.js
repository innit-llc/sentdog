import * as tracking from "./segment.js";
import { analytics } from "./segment.js";
export function onLogin(user) {
  const traits = { email: user.email, plan: user.plan }; // expect: ID-002 unresolved
  if (tracking.analytics) analytics.identify(user.id, traits);
}
