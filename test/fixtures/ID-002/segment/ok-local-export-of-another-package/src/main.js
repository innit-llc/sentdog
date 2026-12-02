import { analytics } from "./events.js";
export function onLogin(user) {
  analytics.identify(user.id, { email: user.email, plan: user.plan });
}
