import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_sessions_percent: 100 }); // expect: SR-007 sdk-default
