import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_sessions_percent: 100,
  record_console: false,
  record_allowed_iframe_origins: ["https://widgets.example.com"], // expect: SR-009 code
});
