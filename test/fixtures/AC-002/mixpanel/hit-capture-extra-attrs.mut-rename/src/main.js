import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_console: false,
  autocapture: {
    pageview: "full-url",
    capture_extra_attrs: ["value", "data-account"], // expect: AC-002 code
  },
});
