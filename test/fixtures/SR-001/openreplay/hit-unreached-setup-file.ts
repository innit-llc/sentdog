import Tracker from "@openreplay/tracker";
const tracker = new Tracker({ projectKey: "fixtureProjectKey01", privateMode: false, consoleMethods: [] }); // expect: SR-001 unresolved
tracker.start();
