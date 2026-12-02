import { HtEventsBrowser } from "@ht-sdks/events-sdk-js-browser";
export const events = HtEventsBrowser.load(
  { writeKey: import.meta.env.VITE_EVENTS_WRITE_KEY },
  { initialPageview: false },
);
export function onSignedIn(account) {
  events.identify(
    account.email, // expect: ID-001 code
    { team: account.team },
  );
}
