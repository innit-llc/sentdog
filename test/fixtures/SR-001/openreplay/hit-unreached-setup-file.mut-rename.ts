import Recorder from "@openreplay/tracker";
const recorder = new Recorder({ projectKey: "fixtureProjectKey01", privateMode: false, consoleMethods: [] }); // expect: SR-001 unresolved
recorder.start();
