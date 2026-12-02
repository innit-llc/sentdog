import * as tracker from "@amplitude/analytics-browser";
tracker.init("another-key", { fetchRemoteConfig: false, autocapture: false });
export function onLogin(member, input) {
  tracker.setUserId(member.email); // expect: ID-001 code
}
