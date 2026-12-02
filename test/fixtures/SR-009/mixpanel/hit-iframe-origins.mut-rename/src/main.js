import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_sessions_percent: 100,
  record_console: false,
  record_allowed_iframe_origins: ["https://widgets.example.com"], // expect: SR-009 code
});
