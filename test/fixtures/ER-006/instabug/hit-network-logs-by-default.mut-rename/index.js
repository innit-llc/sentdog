import BugReporter from "instabug-reactnative";
BugReporter.init({ token: process.env.REPORTER_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
