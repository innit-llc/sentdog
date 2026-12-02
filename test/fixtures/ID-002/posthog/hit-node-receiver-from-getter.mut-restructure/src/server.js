import { analytics } from "./analytics.js";
export function onLogin(user) {
  const client = analytics();
  const properties = { email: user.email, plan: user.plan }; // expect: ID-002 code
  client.identify({ distinctId: user.id, properties });
}
