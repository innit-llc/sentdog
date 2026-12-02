import { newTracker } from "@snowplow/browser-tracker";
import { FormTrackingPlugin, enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
newTracker(
  "sp1",
  "https://collector.example.com",
  {
    appId: "shop",
    plugins: [
      FormTrackingPlugin(),
    ],
  },
);
enableFormTracking({ // expect: AC-002 code
  options: { events: ["submit_form"] },
});
