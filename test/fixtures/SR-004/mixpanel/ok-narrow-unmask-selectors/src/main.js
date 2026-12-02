import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_sessions_percent: 100,
  record_console: false,
  record_unmask_text_selector: ".pricing-table",
  record_unmask_input_selector: "#coupon-code",
});
