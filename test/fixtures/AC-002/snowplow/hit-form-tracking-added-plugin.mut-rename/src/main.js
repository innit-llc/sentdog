import { newTracker, addPlugin } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
newTracker("storefront", "https://collector.example.com", { appId: "store" });
addPlugin({ plugin: FormTrackingPlugin() });
enableFormTracking(); // expect: AC-002 code
