import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, {
  record_console: false,
  autocapture: { // expect: AC-002 unresolved
    pageview: "full-url",
    capture_extra_attrs: globalThis.siteSettings.extraNames,
  },
});
