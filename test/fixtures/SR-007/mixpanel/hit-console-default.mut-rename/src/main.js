import productAnalytics from "mixpanel-browser";
productAnalytics.init(import.meta.env.VITE_ANALYTICS_TOKEN, { record_sessions_percent: 50 }); // expect: SR-007 sdk-default
