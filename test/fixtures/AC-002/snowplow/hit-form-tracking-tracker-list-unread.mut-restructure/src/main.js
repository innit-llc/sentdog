import { newTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
function trackersFromPage() {
  return document.body.dataset.trackers.split(",");
}
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins: [FormTrackingPlugin()] }); // expect: AC-002 unresolved
enableFormTracking({}, trackersFromPage()); // expect: AC-002 unresolved
