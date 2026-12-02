import { newTracker } from "@snowplow/browser-tracker";
import { LinkClickTrackingPlugin, enableLinkClickTracking } from "@snowplow/browser-plugin-link-click-tracking";
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: [LinkClickTrackingPlugin()] });
enableLinkClickTracking({ trackContent: true }); // expect: AC-001 code
