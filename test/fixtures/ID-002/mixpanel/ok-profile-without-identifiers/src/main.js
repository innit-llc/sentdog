import mixpanel from "mixpanel-browser";
mixpanel.init("fixture-token", { record_console: false });
export function onLogin(user) {
  mixpanel.identify(user.id);
  mixpanel.people.set({ plan: user.plan, seats: user.seats });
  mixpanel.track("Signed In", { source: "web" });
}
