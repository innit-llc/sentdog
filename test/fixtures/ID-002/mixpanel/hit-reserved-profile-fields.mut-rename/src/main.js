import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function afterSignIn(account) {
  mixpanel.identify(account.key);
  mixpanel.people.set({ $phone: account.mobile, tier: account.tier }); // expect: ID-002 code
}
