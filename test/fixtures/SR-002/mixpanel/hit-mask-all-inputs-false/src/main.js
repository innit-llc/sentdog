import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_sessions_percent: 100,
  record_console: false,
  record_mask_all_inputs: false, // expect: SR-002 code
});
