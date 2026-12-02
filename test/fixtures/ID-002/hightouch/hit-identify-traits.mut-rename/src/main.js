import { HtEventsBrowser as Collector } from "@ht-sdks/events-sdk-js-browser";
export const collector = Collector.load({ writeKey: import.meta.env.VITE_COLLECTOR_KEY });
export function signIn(profile) {
  collector.identify(profile.key, { phone: profile.mobile }); // expect: ID-002 code
}
