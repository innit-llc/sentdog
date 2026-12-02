import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, { record_console: false });
export function signIn(account) {
  productAnalytics.identify(account.uid);
  productAnalytics.people.set_once({ phone: account.mobile }); // expect: ID-002 code
}
