import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_console: false,
  record_mask_all_text: false, // expect: SR-001 unresolved
});
