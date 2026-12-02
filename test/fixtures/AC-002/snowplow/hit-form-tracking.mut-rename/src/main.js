import { newTracker as createTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin as Forms, enableFormTracking as trackForms } from "@snowplow/browser-plugin-form-tracking";
createTracker("main", "https://events.example.org", { appId: "store", plugins: [Forms()] });
trackForms({ options: { forms: { allowlist: ["signup"] } } }); // expect: AC-002 code
