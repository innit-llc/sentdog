import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_console: false,
  autocapture: {
    capture_text_content: true, // expect: AC-001 code
  },
});
