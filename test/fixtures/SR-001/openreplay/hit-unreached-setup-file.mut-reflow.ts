import Tracker from "@openreplay/tracker";
const tracker = new Tracker({
  projectKey: "fixtureProjectKey01",
  privateMode: false, // expect: SR-001 unresolved
  consoleMethods: [],
});
tracker.start();
