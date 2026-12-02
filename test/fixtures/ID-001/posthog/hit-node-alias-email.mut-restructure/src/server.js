import { client } from "./analytics.js";
export function onEmailChange(user, previous) {
  const link = { distinctId: previous.id, alias: user.email }; // expect: ID-001 code
  client.alias(link);
}
