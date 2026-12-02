import { AnalyticsBrowser as Messaging } from "@customerio/cdp-analytics-browser";
export const messaging = Messaging.load({ writeKey: import.meta.env.VITE_MESSAGING_KEY });
export function register(person) {
  messaging.identify(person.uid, { email: person.mail, tier: person.tier }); // expect: ID-002 code
}
