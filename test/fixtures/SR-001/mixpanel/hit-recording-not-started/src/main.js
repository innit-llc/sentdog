import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_console: false,
  record_mask_all_text: false, // expect: SR-001 unresolved
});
