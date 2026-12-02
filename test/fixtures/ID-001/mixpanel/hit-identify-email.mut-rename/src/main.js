import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, { record_console: false });
export function signIn(account) {
  productAnalytics.identify(account.email); // expect: ID-001 code
}
