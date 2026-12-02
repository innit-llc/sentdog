import { newTracker as startTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin as FormsPlugin, enableFormTracking as watchForms } from "@snowplow/browser-plugin-form-tracking";
startTracker("main", "https://events.example.org", { appId: "store", plugins: [FormsPlugin()] }); // expect: AC-002 unresolved
watchForms({}, window.trackerNames); // expect: AC-002 unresolved
