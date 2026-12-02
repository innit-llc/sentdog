import { newTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: [FormTrackingPlugin()] }); // expect: AC-002 unresolved
enableFormTracking({}, window.formTrackers); // expect: AC-002 unresolved
