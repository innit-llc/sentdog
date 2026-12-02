import { analytics } from "./analytics.js";

export function onLogin(user) {
  analytics()?.identify({
    distinctId: user.id,
    properties: {
      email: user.email, // expect: ID-002 code
      plan: user.plan,
    },
  });
}
