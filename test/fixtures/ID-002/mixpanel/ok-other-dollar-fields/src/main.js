import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(me) {
  mixpanel.identify(me.id);
  mixpanel.people.set({ $avatar: me.avatarUrl, $created: me.createdAt, $timezone: me.timezone, $user_name: me.login, plan: me.plan });
}
