import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onReset(form) {
  mixpanel.track("Password Reset", {
    step: 2,
    password: form.password, // expect: ER-003 code
  });
}
