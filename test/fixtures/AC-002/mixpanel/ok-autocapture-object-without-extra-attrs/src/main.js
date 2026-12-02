import mixpanel from "mixpanel-browser";
const capture = { pageview: "full-url", click: true, scroll: false };
mixpanel.init("fixture-token", { record_console: false, autocapture: capture });
