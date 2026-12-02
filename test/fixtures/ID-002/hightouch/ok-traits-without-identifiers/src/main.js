import { HtEventsBrowser } from "@ht-sdks/events-sdk-js-browser";
export const events = HtEventsBrowser.load({ writeKey: import.meta.env.VITE_EVENTS_WRITE_KEY });
export function onSignedIn(account) {
  events.identify(account.id, { team: account.team, seats: account.seats });
  events.track("Signed In", { method: "password" });
}
