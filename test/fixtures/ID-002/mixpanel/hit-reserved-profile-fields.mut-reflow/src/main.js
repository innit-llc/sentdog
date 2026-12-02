import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(me) {
  mixpanel.identify(me.id);
  mixpanel.people.set({
    plan: me.plan,
    $first_name: me.givenName, // expect: ID-002 code
    $last_name: me.familyName,
  });
}
