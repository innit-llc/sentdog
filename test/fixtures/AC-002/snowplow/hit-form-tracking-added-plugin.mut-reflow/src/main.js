import { newTracker, addPlugin } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
newTracker("sp1", "https://collector.example.com", { appId: "shop" }); addPlugin({
  plugin: FormTrackingPlugin(),
});
enableFormTracking( // expect: AC-002 code
  {}
);
