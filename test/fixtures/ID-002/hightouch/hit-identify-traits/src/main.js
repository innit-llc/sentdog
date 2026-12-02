import { HtEventsBrowser } from "@ht-sdks/events-sdk-js-browser";
export const events = HtEventsBrowser.load({ writeKey: import.meta.env.VITE_EVENTS_WRITE_KEY });
export function onSignedIn(account) {
  events.identify(account.id, { email: account.email, team: account.team }); // expect: ID-002 code
}
