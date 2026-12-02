import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_sessions_percent: 100,
  record_mask_all_inputs: false, // expect: SR-002 unresolved
});
