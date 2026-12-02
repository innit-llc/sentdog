import { newTracker, trackPageView } from "@snowplow/browser-tracker";
import { ButtonClickTrackingPlugin } from "@snowplow/browser-plugin-button-click-tracking";
// The plugin is listed but button click tracking is never turned on.
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: [ButtonClickTrackingPlugin()] });
trackPageView();
