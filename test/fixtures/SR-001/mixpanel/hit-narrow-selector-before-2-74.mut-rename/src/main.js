import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_sessions_percent: 100,
  record_console: false,
  record_mask_text_selector: ".private", // expect: SR-001 unresolved
});
