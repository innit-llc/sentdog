import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_console: false,
  autocapture: {
    pageview: "full-url",
    capture_text_content: true, // expect: AC-001 code
  },
});
