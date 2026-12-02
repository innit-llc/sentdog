import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(me) {
  mixpanel.identify(me.id);
  mixpanel.people.set({ $email: me.email, $name: me.name, plan: me.plan }); // expect: ID-002 code
}
