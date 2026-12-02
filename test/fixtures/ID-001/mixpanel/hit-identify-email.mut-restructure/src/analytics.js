import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export const analytics = mixpanel;
