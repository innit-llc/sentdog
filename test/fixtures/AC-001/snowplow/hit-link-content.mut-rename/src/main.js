import { newTracker as createTracker } from "@snowplow/browser-tracker";
import { LinkClickTrackingPlugin as Links, enableLinkClickTracking as trackLinks } from "@snowplow/browser-plugin-link-click-tracking";
createTracker("main", "https://events.example.org", { appId: "store", plugins: [Links()] });
trackLinks({ pseudoClicks: true, trackContent: true }); // expect: AC-001 code
