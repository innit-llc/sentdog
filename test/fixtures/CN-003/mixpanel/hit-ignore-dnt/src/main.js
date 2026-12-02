import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", {
  record_console: false,
  ignore_dnt: true, // expect: CN-003 code
});
