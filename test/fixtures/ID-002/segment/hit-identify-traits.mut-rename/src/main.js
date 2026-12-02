import { AnalyticsBrowser as Cdp } from "@segment/analytics-next";
export const cdp = Cdp.load({ writeKey: import.meta.env.VITE_CDP_KEY });
export function signIn(account) {
  cdp.identify(account.uid, { phone: account.mobile, tier: account.tier }); // expect: ID-002 code
}
