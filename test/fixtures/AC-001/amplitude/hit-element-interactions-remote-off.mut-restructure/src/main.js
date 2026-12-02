import { init } from "@amplitude/analytics-browser";
const capture = { elementInteractions: true }; // expect: AC-001 code
const options = { fetchRemoteConfig: false, autocapture: capture };
export function start() {
  init("project-key", options);
}
start();
