import { newTracker } from "@snowplow/browser-tracker";
import { enableLinkClickTracking } from "@snowplow/browser-plugin-link-click-tracking";
newTracker("sp1", "https://collector.example.com", { appId: "shop" });
enableLinkClickTracking({ trackContent: true }); // expect: AC-001 unresolved
