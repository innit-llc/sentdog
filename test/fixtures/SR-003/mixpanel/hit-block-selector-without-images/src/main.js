import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_sessions_percent: 100,
  record_console: false,
  record_block_selector: "video", // expect: SR-003 code
});
