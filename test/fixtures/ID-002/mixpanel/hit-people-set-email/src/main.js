import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(user) {
  mixpanel.identify(user.id);
  mixpanel.people.set({ email: user.email, plan: user.plan }); // expect: ID-002 code
}
