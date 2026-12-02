import { newTracker as startTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
startTracker("main", "https://events.example.org", { appId: "store", plugins: [FormTrackingPlugin()] });
startTracker("news", "https://events.example.org", { appId: "journal" });
enableFormTracking({}, ["news"]); // expect: AC-002 unresolved
