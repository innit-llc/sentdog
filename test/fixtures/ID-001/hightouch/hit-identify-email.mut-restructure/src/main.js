import { events } from "./events.js";
export function onSignedIn(account) {
  const { email } = account;
  events.identify(email); // expect: ID-001 code
}
