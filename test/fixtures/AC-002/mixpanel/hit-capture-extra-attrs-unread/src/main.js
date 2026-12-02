import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_console: false,
  autocapture: { // expect: AC-002 unresolved
    capture_extra_attrs: window.trackedAttributeNames,
  },
});
