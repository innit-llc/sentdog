import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_sessions_percent: 100,
  record_console: false,
  record_canvas: true, // expect: SR-008 code
});
