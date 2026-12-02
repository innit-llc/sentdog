import { newTracker, addPlugin } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
const formPlugin = { plugin: FormTrackingPlugin() };
newTracker("sp1", "https://collector.example.com", { appId: "shop" });
addPlugin(formPlugin);
enableFormTracking({ options: {} }); // expect: AC-002 code
