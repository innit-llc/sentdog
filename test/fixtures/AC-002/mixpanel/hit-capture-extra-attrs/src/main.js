import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_console: false,
  autocapture: {
    capture_extra_attrs: ["value", "data-account"], // expect: AC-002 code
  },
});
