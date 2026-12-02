import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_console: false,
  ignore_dnt: true, // expect: CN-003 code
});
