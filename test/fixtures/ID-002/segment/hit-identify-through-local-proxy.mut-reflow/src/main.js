import { analytics } from "./segment.js";

export function onLogin(user) {
  analytics.identify(
    user.id,
    {
      email: user.email, // expect: ID-002 unresolved
      plan: user.plan,
    },
  );
}
