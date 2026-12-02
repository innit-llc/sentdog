import mixpanel from "mixpanel-browser";
mixpanel.init( // expect: SR-007 sdk-default
  "fixture-token",
  {
    record_sessions_percent: 100,
  },
);
