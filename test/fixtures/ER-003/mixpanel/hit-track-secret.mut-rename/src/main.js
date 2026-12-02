import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, { record_console: false });
export function rotate(input) {
  productAnalytics.register({ password: input.passphrase }); // expect: ER-003 code
}
