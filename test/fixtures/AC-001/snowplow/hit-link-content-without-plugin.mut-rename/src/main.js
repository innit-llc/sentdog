import { newTracker as createTracker } from "@snowplow/browser-tracker";
import { enableLinkClickTracking as trackLinks } from "@snowplow/browser-plugin-link-click-tracking";
import { FormTrackingPlugin as Forms } from "@snowplow/browser-plugin-form-tracking";
createTracker("main", "https://events.example.org", { appId: "store", plugins: [Forms()] });
trackLinks({ pseudoClicks: true, trackContent: true }); // expect: AC-001 unresolved
