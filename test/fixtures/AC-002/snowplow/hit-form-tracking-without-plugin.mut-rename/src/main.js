import { newTracker as createTracker } from "@snowplow/browser-tracker";
import { enableFormTracking as trackForms } from "@snowplow/browser-plugin-form-tracking";
import { LinkClickTrackingPlugin as Links } from "@snowplow/browser-plugin-link-click-tracking";
createTracker("main", "https://events.example.org", { appId: "store", plugins: [Links()] });
trackForms({ options: { forms: { allowlist: ["signup"] } } }); // expect: AC-002 unresolved
