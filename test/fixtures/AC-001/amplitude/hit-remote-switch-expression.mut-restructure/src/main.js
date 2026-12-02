import { init } from "@amplitude/analytics-browser";
const settings = { remote: window.location.hash === "#remote" };
const capture = { elementInteractions: true }; // expect: AC-001 unresolved
const options = { fetchRemoteConfig: settings.remote, autocapture: capture };
export function start() {
  init("project-key", options);
}
start();
