import { newTracker } from "@snowplow/browser-tracker";
import { enableLinkClickTracking } from "@snowplow/browser-plugin-link-click-tracking";
import { trackerPlugins } from "./plugins.js";
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: trackerPlugins() });
enableLinkClickTracking();
