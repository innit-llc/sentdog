import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(user) {
  mixpanel.people.set({
    plan: user.plan,
    email: user.email, // expect: ID-002 code
  });
}
