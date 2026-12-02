import { newTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin } from "@snowplow/browser-plugin-form-tracking";
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: [FormTrackingPlugin()] });
