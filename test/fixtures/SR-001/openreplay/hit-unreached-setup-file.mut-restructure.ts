import Tracker from "@openreplay/tracker";
const settings = {
  projectKey: "fixtureProjectKey01",
  privateMode: false, // expect: SR-001 unresolved
  consoleMethods: [],
};
function startRecording() {
  const tracker = new Tracker(settings);
  tracker.start();
}
startRecording();
