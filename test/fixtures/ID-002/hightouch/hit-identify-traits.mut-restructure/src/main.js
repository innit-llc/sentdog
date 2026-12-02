import { events } from "./events.js";
export function onSignedIn(account) {
  const traits = { name: account.displayName, team: account.team }; // expect: ID-002 code
  events.identify(traits);
}
