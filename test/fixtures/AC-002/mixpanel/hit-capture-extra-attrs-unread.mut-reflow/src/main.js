import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false, autocapture: { capture_extra_attrs: window.trackedAttributeNames } }); // expect: AC-002 unresolved
