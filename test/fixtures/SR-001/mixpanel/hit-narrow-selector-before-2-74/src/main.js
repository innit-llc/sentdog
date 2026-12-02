import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_sessions_percent: 100,
  record_console: false,
  record_mask_text_selector: ".private", // expect: SR-001 unresolved
});
