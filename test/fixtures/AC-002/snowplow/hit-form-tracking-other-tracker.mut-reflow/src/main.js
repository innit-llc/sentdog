import { newTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
newTracker(
  "sp1",
  "https://collector.example.com",
  { appId: "shop", plugins: [FormTrackingPlugin()] }
);
newTracker("sp2", "https://collector.example.com", {
  appId: "blog",
});
enableFormTracking( // expect: AC-002 unresolved
  {},
  ["sp2"]
);
