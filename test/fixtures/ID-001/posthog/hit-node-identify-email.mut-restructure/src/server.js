import { client } from "./analytics.js";
export function onSignup(user) {
  const payload = { distinctId: user.email, properties: { plan: user.plan } }; // expect: ID-001 code
  client.identify(payload);
}
