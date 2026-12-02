import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(user) {
  mixpanel.identify(
    user.email, // expect: ID-001 code
  );
}
