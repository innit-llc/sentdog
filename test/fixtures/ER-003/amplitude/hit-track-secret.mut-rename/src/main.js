import * as tracker from "@amplitude/analytics-browser";
tracker.init("another-key", { fetchRemoteConfig: false, autocapture: false });
export function onLogin(member, input) {
  tracker.track("Login", { password: input.password }); // expect: ER-003 code
}
