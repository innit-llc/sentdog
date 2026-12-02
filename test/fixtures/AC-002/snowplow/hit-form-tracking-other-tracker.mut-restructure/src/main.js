import { newTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
const blogTrackers = ["sp2"];
newTracker("sp2", "https://collector.example.com", { appId: "blog" });
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: [FormTrackingPlugin()] });
const formConfig = {};
enableFormTracking(formConfig, blogTrackers); // expect: AC-002 unresolved
